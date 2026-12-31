import { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { AppShell } from './components/AppShell';
import { VyraLoader } from './components/VyraLoader';
import {
  FlyingPlaneController,
  type FlyingPlaneHandle,
} from './components/FlyingPlaneController';
import {
  DEMO_ACCOUNTS,
  DEMO_INCIDENTS,
  DEMO_MEDIA,
  DEMO_MESSAGES,
} from './data/demoData';
import type { Account, EvidenceRecord, Incident, Message, ScreenId } from './types/domain';
import { RuleDetectionClient } from './detection/workerClient';
import type { MessageDetectionResult } from './detection/types';
import { computeAccountLinks } from './linking/accountLinker';
import {
  appendChainEntry,
  hashBytes,
  verifyEvidenceChain,
  type ChainEntryType,
  type ChainVerificationResult,
  type SealedEvidenceEntry,
} from './crypto/chain';
import { exportEncryptedCasePack } from './crypto/package';
import {
  mergeReceiptAttempt,
  selectExportableReceipt,
} from './crypto/receiptRules';
import type { DeviceSigningKeyPair } from './crypto/signing';
import { verifyStoredChainAgainstSummary } from './crypto/signedSummary';
import { createWriteQueue } from './crypto/writeQueue';
import {
  commitCaseWriteTransaction,
  initializeVault,
  isVaultInitialized,
  loadEncryptedCaseState,
  loadEncryptedChainEntries,
  loadLatestReceipt,
  loadSignedSummary,
  resetLocalVault,
  saveEncryptedCaseState,
  saveLatestReceipt,
  unlockVault,
  type StoredReceiptRow,
} from './storage/evidenceDb';
import { requestChainTimestamp } from './services/timestampClient';
import { IntroScreen } from './screens/IntroScreen';
import {
  INITIAL_INBOX_VIEW_STATE,
  InboxScreen,
  type InboxViewState,
  type NewDemoMessageDraft,
} from './screens/InboxScreen';
import { CaseScreen } from './screens/CaseScreen';
import { EvidenceScreen } from './screens/EvidenceScreen';
import { VerifierScreen } from './screens/VerifierScreen';
import {
  ComplaintScreen,
  type ComplaintDraftState,
} from './screens/ComplaintScreen';
import { AttackGraphScreen } from './screens/AttackGraphScreen';
import { AiReviewScreen } from './screens/AiReviewScreen';
import { DemoScreen } from './screens/DemoScreen';
import { AuthScreen } from './auth/AuthScreen';
import { firebaseAuth, isFirebaseConfigured } from './auth/firebase';
import {
  INITIAL_COMPLAINT_OPTIONS,
  scrubDraftOnLock,
  type ComplaintOptions,
} from './utils/complaintPack';

type AppView =
  | 'intro'
  | ScreenId
  | 'verify'
  | 'complaint'
  | 'graph'
  | 'ai-review'
  | 'demo';

/** Views that must always open without sign-in, including offline in a fresh profile. */
const PUBLIC_LOCAL_VIEWS = new Set<AppView>([
  'intro',
  'demo',
  'inbox',
  'case',
  'evidence',
  'graph',
  'verify',
  'complaint',
]);

interface UndoState {
  label: string;
  restore?: () => void;
}

type AuthMode = 'sign-in' | 'sign-up';

interface AuthenticatedAppProps extends AppProps {
  isAuthenticated: boolean;
  user: User | null;
  onRequireAuth: (nextView: AppView) => void;
  onOpenAuth: (mode: AuthMode) => void;
  onSignOut: () => Promise<void>;
  requestedView: AppView | null;
}

interface AttachedMediaMap {
  [id: string]: {
    fileName: string;
    sizeBytes: number;
    sha256: string;
    attachedAt: string;
  };
}

interface CaseMutationPlan {
  nextIncident: Incident;
  nextAttached: AttachedMediaMap;
  appendDraft?: {
    entryType: Exclude<ChainEntryType, 'update_note'>;
    targetId: string;
    claimedAt: string | null;
    payload: Record<string, unknown>;
    mediaHashes?: Record<string, string | null>;
  };
  successLabel: string;
  undoAction?: () => void;
}

type CaseMutationBuilder = (
  latestIncident: Incident,
  latestAttached: AttachedMediaMap,
  latestChain: SealedEvidenceEntry[]
) => CaseMutationPlan | null;

export interface AppProps {
  /** Optional override used only by tests to simulate vault check / lock states. */
  initialVaultState?: {
    ready: boolean;
    exists: boolean;
  };
  /** Optional inactivity timeout override honored in dev/test builds only. */
  autoLockMs?: number;
  /** Optional override used only by tests to simulate Firebase auth configured with no user. */
  requireAuthOverride?: boolean;
}

const DEFAULT_AUTO_LOCK_MS = 3 * 60 * 1000;

function resolveAutoLockMs(propOverride?: number): number {
  const isDevOrTest =
    Boolean(import.meta.env.DEV) || import.meta.env.MODE === 'test';
  if (!isDevOrTest) {
    return DEFAULT_AUTO_LOCK_MS;
  }
  if (typeof propOverride === 'number' && propOverride >= 50) {
    return propOverride;
  }
  if (typeof window !== 'undefined') {
    const param = new URLSearchParams(window.location.search).get('autolockMs');
    const parsedParam = param ? Number(param) : Number.NaN;
    if (Number.isFinite(parsedParam) && parsedParam >= 50) {
      return parsedParam;
    }
  }
  const envVal = Number(import.meta.env.VITE_AUTO_LOCK_MS);
  if (Number.isFinite(envVal) && envVal >= 50) {
    return envVal;
  }
  return DEFAULT_AUTO_LOCK_MS;
}

const TEST_SENDER_ACCOUNT: Account = {
  id: 'acc-test-sender',
  handle: '@test_sender',
  displayName: 'Test sender',
  platform: 'Simulated messenger',
  contextNote: 'User-entered test message in this demo inbox.',
  createdAt: '2026-12-25T00:00:00+05:30',
  isSimulated: true,
};

function buildEvidenceRecordsFromIncident(
  incident: Incident,
  attachedMediaHashes: AttachedMediaMap,
  allMessages: Message[]
): EvidenceRecord[] {
  const messageRecords: EvidenceRecord[] = incident.messageIds
    .map((messageId, index): EvidenceRecord | null => {
      const msg = allMessages.find((m) => m.id === messageId);
      if (!msg) {
        return null;
      }
      const mediaHashes: Record<string, string | null> = {};
      for (const mediaId of msg.mediaIds) {
        mediaHashes[mediaId] = null;
      }
      return {
        id: `ev-msg-${String(index + 1).padStart(3, '0')}`,
        incidentId: incident.id,
        sourceType: 'message',
        sourceId: msg.id,
        claimedAt: msg.claimedAt,
        importedAt: msg.importedAt,
        recordHash: null,
        previousHash: null,
        mediaHashes,
        verificationState: null,
        timestampReceiptState: null,
        isSimulated: true,
      };
    })
    .filter((rec): rec is EvidenceRecord => rec !== null);

  const mediaRecords: EvidenceRecord[] = incident.mediaIds
    .map((mediaId, index): EvidenceRecord | null => {
      const item = DEMO_MEDIA.find((m) => m.id === mediaId);
      if (!item) {
        return null;
      }
      return {
        id: `ev-med-${String(index + 1).padStart(3, '0')}`,
        incidentId: incident.id,
        sourceType: 'media',
        sourceId: item.id,
        claimedAt: item.createdAt,
        importedAt: '2026-12-20T09:13:05+05:30',
        recordHash: null,
        previousHash: null,
        mediaHashes: { [item.id]: null },
        verificationState: null,
        timestampReceiptState: null,
        isSimulated: true,
      };
    })
    .filter((rec): rec is EvidenceRecord => rec !== null);

  const realAttachedRecords: EvidenceRecord[] = Object.entries(
    attachedMediaHashes
  ).map(([id, info]) => ({
    id,
    incidentId: incident.id,
    sourceType: 'media',
    sourceId: id,
    claimedAt: info.attachedAt,
    importedAt: info.attachedAt,
    recordHash: null,
    previousHash: null,
    mediaHashes: { [info.fileName]: info.sha256 },
    verificationState: null,
    timestampReceiptState: null,
    isSimulated: false,
  }));

  return [...messageRecords, ...mediaRecords, ...realAttachedRecords];
}

function deriveAccountIds(
  messageIds: string[],
  allMessages: Message[]
): string[] {
  return Array.from(
    new Set(
      messageIds
        .map((id) => allMessages.find((m) => m.id === id))
        .filter((item) => item && item.direction === 'incoming')
        .map((item) => item!.accountId)
    )
  );
}

function deriveMediaIds(
  messageIds: string[],
  allMessages: Message[]
): string[] {
  const mediaIds = new Set<string>();
  for (const id of messageIds) {
    const msg = allMessages.find((m) => m.id === id);
    if (!msg) {
      continue;
    }
    for (const mediaId of msg.mediaIds) {
      mediaIds.add(mediaId);
    }
  }
  return Array.from(mediaIds);
}

const INTEGRITY_LOCK_MESSAGE =
  'Vault integrity check failed. Changes, sealing, timestamping, and export are blocked until you reset the vault.';

function AuthenticatedApp({
  initialVaultState,
  autoLockMs,
  isAuthenticated,
  user,
  onRequireAuth,
  onOpenAuth,
  onSignOut,
  requestedView,
}: AuthenticatedAppProps) {
  const effectiveAutoLockMs = useMemo(
    () => resolveAutoLockMs(autoLockMs),
    [autoLockMs]
  );
  const [view, setView] = useState<AppView>(() => {
    if (typeof window !== 'undefined') {
      if (window.location.hash === '#verify') {
        return 'verify';
      }
      if (window.location.hash === '#complaint') {
        return 'complaint';
      }
      if (window.location.hash === '#graph') {
        return 'graph';
      }
      if (window.location.hash === '#ai-review') {
        return 'ai-review';
      }
      if (window.location.hash === '#demo') {
        return 'demo';
      }
    }
    return 'intro';
  });
  const [isLight, setIsLight] = useState(false);
  const [showOpeningLoader, setShowOpeningLoader] = useState(
    () => import.meta.env.MODE !== 'test'
  );
  const [openingSceneReady, setOpeningSceneReady] = useState(false);
  const [incident, setIncident] = useState<Incident>(() => DEMO_INCIDENTS[0]!);
  const [inboxViewState, setInboxViewState] = useState<InboxViewState>(
    INITIAL_INBOX_VIEW_STATE
  );
  const [undoState, setUndoState] = useState<UndoState | null>(null);
  const [inboxMessages, setInboxMessages] = useState<Message[]>(DEMO_MESSAGES);
  const [detectionResults, setDetectionResults] = useState<
    Map<string, MessageDetectionResult>
  >(() => new Map());
  const [detectionMeta, setDetectionMeta] = useState<{
    runtime: 'web_worker' | 'fallback';
    totalMs: number;
    busy: boolean;
  }>({ runtime: 'web_worker', totalMs: 0, busy: true });
  const [releasedMessageIds, setReleasedMessageIds] = useState<Set<string>>(
    () => new Set()
  );
  const [maskResetEpoch, setMaskResetEpoch] = useState(0);
  const [quickHidden, setQuickHidden] = useState(false);
  const [complaintOptions, setComplaintOptions] = useState<ComplaintOptions>(
    INITIAL_COMPLAINT_OPTIONS
  );
  const [complaintDrafts, setComplaintDrafts] = useState<ComplaintDraftState>({
    platformDraft: null,
    cybercrimeDraft: null,
  });
  const [localAiToken, setLocalAiToken] = useState('');
  const [aiReviewResetEpoch, setAiReviewResetEpoch] = useState(0);
  const [demoResetEpoch, setDemoResetEpoch] = useState(0);
  const localAiTokenRef = useRef('');
  localAiTokenRef.current = localAiToken;
  const detectionClientRef = useRef<RuleDetectionClient | null>(null);
  const inboxMessagesRef = useRef<Message[]>(inboxMessages);
  const detectionResultsRef =
    useRef<Map<string, MessageDetectionResult>>(detectionResults);
  const releasedMessageIdsRef = useRef<Set<string>>(releasedMessageIds);
  const complaintOptionsRef = useRef<ComplaintOptions>(complaintOptions);
  const hasRevealedDetailRef = useRef(false);
  const lastActivityAtRef = useRef(Date.now());
  inboxMessagesRef.current = inboxMessages;
  detectionResultsRef.current = detectionResults;
  releasedMessageIdsRef.current = releasedMessageIds;
  complaintOptionsRef.current = complaintOptions;

  // Encrypted local vault & Stage 2 chain state
  const hasIdb = typeof indexedDB !== 'undefined';
  const [vaultReady, setVaultReady] = useState<boolean>(
    initialVaultState ? initialVaultState.ready : !hasIdb
  );
  const [vaultInit, setVaultInit] = useState<boolean>(
    initialVaultState ? initialVaultState.exists : false
  );
  const [vaultKey, setVaultKey] = useState<CryptoKey | null>(null);
  const [signingKeyPair, setSigningKeyPair] =
    useState<DeviceSigningKeyPair | null>(null);
  const [vaultIntegrityFailed, setVaultIntegrityFailed] = useState(false);
  const [vaultBusy, setVaultBusy] = useState(false);
  const [vaultStatus, setVaultStatus] = useState<string | null>(null);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [sealedEntries, setSealedEntries] = useState<SealedEvidenceEntry[]>([]);
  const [verification, setVerification] =
    useState<ChainVerificationResult | null>(null);
  const [receiptRow, setReceiptRow] = useState<StoredReceiptRow | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [attachedMediaHashes, setAttachedMediaHashes] =
    useState<AttachedMediaMap>({});

  // Refs hold the latest committed state so queued tasks never compute from stale click closures
  const writeQueueRef = useRef(createWriteQueue());
  const sealedEntriesRef = useRef<SealedEvidenceEntry[]>([]);
  const incidentRef = useRef<Incident>(incident);
  const attachedRef = useRef<AttachedMediaMap>(attachedMediaHashes);
  const vaultKeyRef = useRef<CryptoKey | null>(vaultKey);
  const signingPairRef = useRef<DeviceSigningKeyPair | null>(signingKeyPair);
  const vaultIntegrityFailedRef = useRef<boolean>(vaultIntegrityFailed);

  sealedEntriesRef.current = sealedEntries;
  incidentRef.current = incident;
  attachedRef.current = attachedMediaHashes;
  vaultKeyRef.current = vaultKey;
  signingPairRef.current = signingKeyPair;
  vaultIntegrityFailedRef.current = vaultIntegrityFailed;

  const switchRef = useRef<HTMLButtonElement | null>(null);
  const planeRef = useRef<FlyingPlaneHandle | null>(null);

  useEffect(() => {
    document.title = quickHidden ? 'Notes' : 'VYRA';
  }, [quickHidden]);

  useEffect(() => {
    if (!showOpeningLoader) {
      return;
    }
    if (view !== 'intro') {
      setOpeningSceneReady(true);
      return;
    }
    const fallback = window.setTimeout(() => {
      setOpeningSceneReady(true);
    }, 2200);
    return () => window.clearTimeout(fallback);
  }, [showOpeningLoader, view]);

  useEffect(() => {
    document.documentElement.classList.toggle('light', isLight);
    return () => {
      document.documentElement.classList.remove('light');
    };
  }, [isLight]);

  useEffect(() => {
    if (initialVaultState || typeof indexedDB === 'undefined') {
      return;
    }
    let cancelled = false;
    void isVaultInitialized()
      .then((exists) => {
        if (!cancelled) {
          setVaultInit(exists);
          setVaultReady(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setVaultInit(false);
          setVaultReady(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [initialVaultState]);

  useEffect(() => {
    const syncHash = () => {
      if (window.location.hash === '#verify') {
        planeRef.current?.cancelFlight();
        setView('verify');
      } else if (window.location.hash === '#complaint') {
        planeRef.current?.cancelFlight();
        setView('complaint');
      } else if (window.location.hash === '#graph') {
        planeRef.current?.cancelFlight();
        setView('graph');
      } else if (window.location.hash === '#demo') {
        planeRef.current?.cancelFlight();
        setView('demo');
      } else if (window.location.hash === '#ai-review') {
        if (!isAuthenticated) {
          setView('intro');
          return;
        }
        planeRef.current?.cancelFlight();
        setView('ai-review');
      }
    };
    syncHash();
    window.addEventListener('hashchange', syncHash);
    return () => window.removeEventListener('hashchange', syncHash);
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated || !requestedView) {
      return;
    }
    planeRef.current?.cancelFlight();
    setView(requestedView);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [isAuthenticated, requestedView]);

  useEffect(() => {
    const client = new RuleDetectionClient();
    detectionClientRef.current = client;
    return () => {
      client.dispose();
      detectionClientRef.current = null;
    };
  }, []);

  useEffect(() => {
    const client = detectionClientRef.current;
    if (!client) {
      return;
    }
    let cancelled = false;
    setDetectionMeta((prev) => ({ ...prev, busy: true }));
    void client.analyze(inboxMessages).then((batch) => {
      if (cancelled) {
        return;
      }
      setDetectionResults(new Map(batch.results.map((r) => [r.messageId, r])));
      setDetectionMeta({
        runtime: batch.runtime,
        totalMs: batch.totalMs,
        busy: false,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [inboxMessages]);

  const allAccounts = useMemo(() => {
    const needsTestSender = inboxMessages.some(
      (m) => m.accountId === TEST_SENDER_ACCOUNT.id
    );
    return needsTestSender
      ? [...DEMO_ACCOUNTS, TEST_SENDER_ACCOUNT]
      : DEMO_ACCOUNTS;
  }, [inboxMessages]);

  const threadCount = useMemo(
    () => new Set(inboxMessages.map((m) => m.threadId)).size,
    [inboxMessages]
  );

  const evidenceRecords = useMemo(
    () =>
      buildEvidenceRecordsFromIncident(
        incident,
        attachedMediaHashes,
        inboxMessages
      ),
    [incident, attachedMediaHashes, inboxMessages]
  );

  const accountLinks = useMemo(() => {
    const savedSet = new Set(incident.messageIds);
    const savedMessages = inboxMessages.filter((m) => savedSet.has(m.id));
    return computeAccountLinks(
      savedMessages,
      DEMO_MEDIA,
      detectionResults,
      releasedMessageIds
    );
  }, [incident.messageIds, inboxMessages, detectionResults, releasedMessageIds]);

  function handleNavigate(nextView: AppView) {
    if (!PUBLIC_LOCAL_VIEWS.has(nextView) && !isAuthenticated) {
      onRequireAuth(nextView);
      return;
    }
    planeRef.current?.cancelFlight();
    if (nextView === 'verify') {
      window.location.hash = 'verify';
    } else if (nextView === 'complaint') {
      window.location.hash = 'complaint';
    } else if (nextView === 'graph') {
      window.location.hash = 'graph';
    } else if (nextView === 'ai-review') {
      window.location.hash = 'ai-review';
    } else if (nextView === 'demo') {
      window.location.hash = 'demo';
    } else if (
      window.location.hash === '#verify' ||
      window.location.hash === '#complaint' ||
      window.location.hash === '#graph' ||
      window.location.hash === '#ai-review' ||
      window.location.hash === '#demo'
    ) {
      history.replaceState(
        null,
        '',
        window.location.pathname + window.location.search
      );
    }
    setView(nextView);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function handleToggleTheme() {
    setIsLight((prev) => !prev);
  }

  function handleSwitchClick() {
    planeRef.current?.triggerFlight();
  }

  function blockWithMessage(message: string): false {
    setVaultError(message);
    setUndoState({ label: message });
    return false;
  }

  function ensureCanModifyCase(): boolean {
    if (!vaultReady) {
      return blockWithMessage(
        'Checking local vault status. Please wait a moment before making changes.'
      );
    }
    if (vaultInit && !vaultKeyRef.current) {
      return blockWithMessage(
        'Vault is locked. Unlock your vault in Evidence before making changes.'
      );
    }
    if (vaultIntegrityFailedRef.current) {
      return blockWithMessage(INTEGRITY_LOCK_MESSAGE);
    }
    return true;
  }

  /**
   * Computes every case mutation INSIDE the queued task from the latest saved
   * state and commits caseState, new chain row, and signed summary in ONE
   * atomic IndexedDB transaction.
   */
  function enqueueCaseMutation(builder: CaseMutationBuilder): Promise<boolean> {
    if (!ensureCanModifyCase()) {
      return Promise.resolve(false);
    }

    return writeQueueRef.current.enqueue(async () => {
      if (vaultIntegrityFailedRef.current) {
        return blockWithMessage(INTEGRITY_LOCK_MESSAGE);
      }

      const activeKey = vaultKeyRef.current;
      const activePair = signingPairRef.current;

      if (vaultInit && (!activeKey || !activePair)) {
        return blockWithMessage(
          'Vault is locked. Unlock your vault in Evidence before making changes.'
        );
      }

      const plan = builder(
        incidentRef.current,
        attachedRef.current,
        sealedEntriesRef.current
      );
      if (!plan) {
        return false;
      }

      if (!activeKey || !activePair) {
        // No vault exists yet: update in-memory Stage 1 state only
        incidentRef.current = plan.nextIncident;
        attachedRef.current = plan.nextAttached;
        setIncident(plan.nextIncident);
        setAttachedMediaHashes(plan.nextAttached);
        setUndoState({ label: plan.successLabel, restore: plan.undoAction });
        return true;
      }

      try {
        const currentChain = sealedEntriesRef.current;
        let newEntries: SealedEvidenceEntry[] = [];
        let nextChain = currentChain;
        let latestHash: string | null =
          currentChain.length > 0
            ? currentChain[currentChain.length - 1]!.recordHash
            : null;

        if (plan.appendDraft) {
          const permanentId = `rec-${String(currentChain.length + 1).padStart(4, '0')}`;
          const entry = await appendChainEntry(currentChain, {
            id: permanentId,
            entryType: plan.appendDraft.entryType,
            targetId: plan.appendDraft.targetId,
            claimedAt: plan.appendDraft.claimedAt,
            importedAt: new Date().toISOString(),
            payload: plan.appendDraft.payload,
            mediaHashes: plan.appendDraft.mediaHashes ?? {},
          });
          newEntries = [entry];
          nextChain = [...currentChain, entry];
          latestHash = entry.recordHash;
        }

        // Single atomic IndexedDB transaction: all succeed or all roll back
        await commitCaseWriteTransaction(
          activeKey,
          activePair,
          {
            messageIds: plan.nextIncident.messageIds,
            userNote: plan.nextIncident.userNote,
            updatedAt: plan.nextIncident.updatedAt,
            attachedMediaHashes: plan.nextAttached,
          },
          newEntries,
          nextChain.length,
          latestHash
        );

        sealedEntriesRef.current = nextChain;
        incidentRef.current = plan.nextIncident;
        attachedRef.current = plan.nextAttached;

        setSealedEntries(nextChain);
        setIncident(plan.nextIncident);
        setAttachedMediaHashes(plan.nextAttached);
        if (newEntries.length > 0) {
          setVerification(
            await verifyEvidenceChain(nextChain, {
              recordCount: nextChain.length,
              latestHash,
            })
          );
        }
        setVaultError(null);
        setUndoState({ label: plan.successLabel, restore: plan.undoAction });
        return true;
      } catch {
        const msg = 'Could not save encrypted update. Your change was not saved.';
        setVaultError(msg);
        setUndoState({ label: msg });
        return false;
      }
    });
  }

  async function handleSetupVault(passphrase: string) {
    setVaultBusy(true);
    setVaultError(null);
    setVaultStatus(null);
    try {
      const { key, signingKeyPair: pair } = await initializeVault(passphrase);
      await saveEncryptedCaseState(key, {
        messageIds: incidentRef.current.messageIds,
        userNote: incidentRef.current.userNote,
        updatedAt: incidentRef.current.updatedAt,
        attachedMediaHashes: attachedRef.current,
      });
      vaultKeyRef.current = key;
      signingPairRef.current = pair;
      vaultIntegrityFailedRef.current = false;
      setVaultInit(true);
      setVaultKey(key);
      setSigningKeyPair(pair);
      setVaultIntegrityFailed(false);
      setVaultStatus(
        'Encrypted vault created. Future changes persist after refresh.'
      );
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Failed to create vault.');
    } finally {
      setVaultBusy(false);
    }
  }

  async function handleUnlockVault(passphrase: string) {
    setVaultBusy(true);
    setVaultError(null);
    setVaultStatus(null);
    try {
      const { key, signingKeyPair: pair } = await unlockVault(passphrase);
      const [savedCase, savedEntries, savedSummary, latestReceipt] =
        await Promise.all([
          loadEncryptedCaseState(key),
          loadEncryptedChainEntries(key),
          loadSignedSummary(),
          loadLatestReceipt(),
        ]);

      const check = await verifyStoredChainAgainstSummary(
        savedEntries,
        savedSummary,
        pair.publicKeyJwk
      );

      vaultKeyRef.current = key;
      signingPairRef.current = pair;
      sealedEntriesRef.current = savedEntries;
      vaultIntegrityFailedRef.current = !check.valid;
      setVaultKey(key);
      setSigningKeyPair(pair);
      setSealedEntries(savedEntries);
      setReceiptRow(latestReceipt);
      setVerification(check);
      setVaultIntegrityFailed(!check.valid);

      if (savedCase) {
        const nextIncident: Incident = {
          ...incidentRef.current,
          messageIds: savedCase.messageIds,
          mediaIds: deriveMediaIds(savedCase.messageIds, inboxMessagesRef.current),
          accountIds: deriveAccountIds(
            savedCase.messageIds,
            inboxMessagesRef.current
          ),
          userNote: savedCase.userNote,
          updatedAt: savedCase.updatedAt,
        };
        const nextAttached = savedCase.attachedMediaHashes ?? {};
        incidentRef.current = nextIncident;
        attachedRef.current = nextAttached;
        setIncident(nextIncident);
        setAttachedMediaHashes(nextAttached);
      }

      if (!check.valid) {
        setVaultError(`${check.reason ?? 'Integrity check failed.'} ${INTEGRITY_LOCK_MESSAGE}`);
      } else {
        setVaultStatus('Vault unlocked.');
      }
    } catch (err) {
      setVaultError(
        err instanceof Error ? err.message : 'Incorrect passphrase.'
      );
    } finally {
      setVaultBusy(false);
    }
  }

  function handleLockVault(options?: { silent?: boolean }) {
    setVaultBusy(true);
    void writeQueueRef.current.whenIdle().then(() => {
      vaultKeyRef.current = null;
      signingPairRef.current = null;
      sealedEntriesRef.current = [];
      vaultIntegrityFailedRef.current = false;
      setVaultKey(null);
      setSigningKeyPair(null);
      setSealedEntries([]);
      setVerification(null);
      setVaultIntegrityFailed(false);
      if (!options?.silent) {
        setVaultStatus('Vault locked. Passphrase key cleared from memory.');
      }
      setVaultError(null);
      setVaultBusy(false);
    });
  }

  async function handleResetVault() {
    setVaultBusy(true);
    setVaultError(null);
    try {
      await writeQueueRef.current.whenIdle();
      await resetLocalVault();
      vaultKeyRef.current = null;
      signingPairRef.current = null;
      sealedEntriesRef.current = [];
      vaultIntegrityFailedRef.current = false;
      setVaultInit(false);
      setVaultKey(null);
      setSigningKeyPair(null);
      setSealedEntries([]);
      setVerification(null);
      setVaultIntegrityFailed(false);
      setReceiptRow(null);
      setReceiptError(null);
      setAttachedMediaHashes({});
      setVaultStatus('Local vault reset. Set a new passphrase to begin.');
    } catch {
      setVaultError('Could not reset the local vault.');
    } finally {
      setVaultBusy(false);
    }
  }

  async function handleSealChain() {
    if (vaultIntegrityFailedRef.current) {
      blockWithMessage(INTEGRITY_LOCK_MESSAGE);
      return;
    }
    if (!vaultKeyRef.current || !signingPairRef.current) {
      return;
    }
    setVaultBusy(true);
    setVaultError(null);
    setVaultStatus(null);
    try {
      await writeQueueRef.current.enqueue(async () => {
        if (vaultIntegrityFailedRef.current) {
          blockWithMessage(INTEGRITY_LOCK_MESSAGE);
          return;
        }
        const key = vaultKeyRef.current;
        const pair = signingPairRef.current;
        if (!key || !pair) {
          return;
        }
        const currentChain = sealedEntriesRef.current;
        const workingChain = [...currentChain];
        const newEntries: SealedEvidenceEntry[] = [];
        const existingTargets = new Set(
          currentChain
            .filter((e) => e.entryType === 'add_message')
            .map((e) => e.targetId)
        );

        for (const msgId of incidentRef.current.messageIds) {
          if (existingTargets.has(msgId)) {
            continue;
          }
          const msg = inboxMessagesRef.current.find((m) => m.id === msgId);
          if (!msg) {
            continue;
          }
          const mediaHashes: Record<string, string | null> = {};
          for (const mediaId of msg.mediaIds) {
            mediaHashes[mediaId] = null;
          }
          const entry = await appendChainEntry(workingChain, {
            id: `rec-${String(workingChain.length + 1).padStart(4, '0')}`,
            entryType: 'add_message',
            targetId: msg.id,
            claimedAt: msg.claimedAt,
            importedAt: msg.importedAt,
            payload: {
              accountId: msg.accountId,
              text: msg.text,
              language: msg.language,
            },
            mediaHashes,
          });
          workingChain.push(entry);
          newEntries.push(entry);
        }

        if (newEntries.length === 0) {
          setVaultStatus(
            'Nothing new to seal. All saved messages are already in the chain.'
          );
          return;
        }

        const latestHash = workingChain[workingChain.length - 1]!.recordHash;
        await commitCaseWriteTransaction(
          key,
          pair,
          {
            messageIds: incidentRef.current.messageIds,
            userNote: incidentRef.current.userNote,
            updatedAt: incidentRef.current.updatedAt,
            attachedMediaHashes: attachedRef.current,
          },
          newEntries,
          workingChain.length,
          latestHash
        );
        sealedEntriesRef.current = workingChain;
        setSealedEntries(workingChain);
        setVerification(
          await verifyEvidenceChain(workingChain, {
            recordCount: workingChain.length,
            latestHash,
          })
        );
        setVaultStatus(
          `Sealed ${newEntries.length} new append-only ${
            newEntries.length === 1 ? 'record' : 'records'
          } (${workingChain.length} total).`
        );
      });
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Failed to seal chain.');
    } finally {
      setVaultBusy(false);
    }
  }

  async function handleRetryTimestamp() {
    if (vaultIntegrityFailedRef.current) {
      blockWithMessage(INTEGRITY_LOCK_MESSAGE);
      return;
    }
    const chain = sealedEntriesRef.current;
    if (chain.length === 0) {
      return;
    }
    setVaultBusy(true);
    setReceiptError(null);
    const latestHash = chain[chain.length - 1]!.recordHash;
    const attempt = await requestChainTimestamp(latestHash);
    const merged = mergeReceiptAttempt(
      receiptRow,
      attempt,
      latestHash,
      chain.length
    );

    if (merged.rowToSave) {
      await saveLatestReceipt(merged.rowToSave);
      setReceiptRow(merged.rowToSave);
    }

    if (merged.keptExisting) {
      setReceiptError(
        `${attempt.error ?? 'Timestamp retry failed.'} Kept previous valid receipt.`
      );
    } else {
      setReceiptError(attempt.error);
    }
    setVaultBusy(false);
  }

  async function handleExportEncryptedPack(exportPassphrase: string) {
    if (vaultIntegrityFailedRef.current) {
      blockWithMessage(INTEGRITY_LOCK_MESSAGE);
      return;
    }
    const pair = signingPairRef.current;
    const chain = sealedEntriesRef.current;
    if (!pair || chain.length === 0) {
      return;
    }
    setVaultBusy(true);
    setVaultError(null);
    try {
      const latestHash = chain[chain.length - 1]!.recordHash;
      const exportReceipt = selectExportableReceipt(receiptRow, latestHash);
      const envelope = await exportEncryptedCasePack(
        chain,
        pair,
        exportReceipt,
        exportPassphrase
      );
      const blob = new Blob([JSON.stringify(envelope, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `vyra-case-pack-${new Date().toISOString().slice(0, 10)}.vyra.json`;
      link.click();
      URL.revokeObjectURL(url);
      setVaultStatus(
        exportReceipt
          ? 'Exported encrypted signed case package with matching timestamp receipt.'
          : 'Exported encrypted signed case package (without a matching timestamp receipt).'
      );
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setVaultBusy(false);
    }
  }

  async function handleAttachRealMediaFile(file: File) {
    if (!ensureCanModifyCase() || !vaultKeyRef.current) {
      return;
    }
    setVaultBusy(true);
    setVaultError(null);
    try {
      const buffer = await file.arrayBuffer();
      const sha256 = await hashBytes(buffer);
      const attachedAt = new Date().toISOString();

      const saved = await enqueueCaseMutation((latestIncident, latestAttached) => {
        const id = `real-media-${Object.keys(latestAttached).length + 1}`;
        const nextAttached: AttachedMediaMap = {
          ...latestAttached,
          [id]: {
            fileName: file.name,
            sizeBytes: file.size,
            sha256,
            attachedAt,
          },
        };
        return {
          nextIncident: latestIncident,
          nextAttached,
          appendDraft: {
            entryType: 'attach_media',
            targetId: id,
            claimedAt: null,
            payload: { fileName: file.name, sizeBytes: file.size },
            mediaHashes: { [file.name]: sha256 },
          },
          successLabel: `Hashed real file bytes for ${file.name} and appended to chain.`,
        };
      });
      if (saved) {
        setVaultStatus(
          `Hashed real file bytes for ${file.name} and appended to chain.`
        );
      }
    } catch {
      setVaultError('Could not hash the selected image file.');
    } finally {
      setVaultBusy(false);
    }
  }

  function resetComplaintPrivacyAndScrubDrafts() {
    setComplaintOptions((prev) => ({
      ...prev,
      includeUnmaskedPrivateDetails: false,
      includeHeldMessages: false,
    }));
    setComplaintDrafts((prev) => ({
      platformDraft:
        prev.platformDraft !== null
          ? scrubDraftOnLock(
              prev.platformDraft,
              inboxMessagesRef.current,
              detectionResultsRef.current
            )
          : null,
      cybercrimeDraft:
        prev.cybercrimeDraft !== null
          ? scrubDraftOnLock(
              prev.cybercrimeDraft,
              inboxMessagesRef.current,
              detectionResultsRef.current
            )
          : null,
    }));
  }

  function handleAutoLock() {
    const hadSensitiveState =
      Boolean(vaultKeyRef.current) ||
      releasedMessageIdsRef.current.size > 0 ||
      complaintOptionsRef.current.includeUnmaskedPrivateDetails ||
      complaintOptionsRef.current.includeHeldMessages ||
      hasRevealedDetailRef.current ||
      localAiTokenRef.current.length > 0;

    if (!hadSensitiveState) {
      return;
    }

    planeRef.current?.cancelFlight();
    if (vaultKeyRef.current) {
      handleLockVault({ silent: true });
    }
    setReleasedMessageIds(new Set());
    releasedMessageIdsRef.current = new Set();
    hasRevealedDetailRef.current = false;
    setMaskResetEpoch((prev) => prev + 1);
    setLocalAiToken('');
    localAiTokenRef.current = '';
    setAiReviewResetEpoch((prev) => prev + 1);
    resetComplaintPrivacyAndScrubDrafts();
    setUndoState({
      label:
        'Locked after inactivity. Released messages and private details are hidden again.',
    });
  }

  useEffect(() => {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const handleAutoLockRef = handleAutoLock;

    const scheduleTimer = () => {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
      const elapsed = Date.now() - lastActivityAtRef.current;
      const remaining = Math.max(0, effectiveAutoLockMs - elapsed);
      timeoutId = setTimeout(() => {
        if (Date.now() - lastActivityAtRef.current >= effectiveAutoLockMs) {
          handleAutoLockRef();
          lastActivityAtRef.current = Date.now();
        }
        scheduleTimer();
      }, remaining);
    };

    const checkElapsedAndMaybeLock = () => {
      if (Date.now() - lastActivityAtRef.current >= effectiveAutoLockMs) {
        handleAutoLockRef();
        lastActivityAtRef.current = Date.now();
        scheduleTimer();
        return true;
      }
      return false;
    };

    const handleActivity = () => {
      // Check elapsed time BEFORE resetting the clock (handles wake from sleep)
      if (!checkElapsedAndMaybeLock()) {
        lastActivityAtRef.current = Date.now();
        scheduleTimer();
      }
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        checkElapsedAndMaybeLock();
        scheduleTimer();
      }
    };

    lastActivityAtRef.current = Date.now();
    scheduleTimer();

    window.addEventListener('pointerdown', handleActivity, { passive: true });
    window.addEventListener('keydown', handleActivity);
    window.addEventListener('touchstart', handleActivity, { passive: true });
    window.addEventListener('scroll', handleActivity, { passive: true });
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
      window.removeEventListener('pointerdown', handleActivity);
      window.removeEventListener('keydown', handleActivity);
      window.removeEventListener('touchstart', handleActivity);
      window.removeEventListener('scroll', handleActivity);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [effectiveAutoLockMs]);

  function handleDetailRevealChange(hasRevealed: boolean) {
    if (hasRevealed) {
      hasRevealedDetailRef.current = true;
    }
  }

  function handleQuickHide() {
    planeRef.current?.cancelFlight();
    if (vaultKeyRef.current) {
      handleLockVault({ silent: true });
    }
    setReleasedMessageIds(new Set());
    releasedMessageIdsRef.current = new Set();
    hasRevealedDetailRef.current = false;
    setMaskResetEpoch((prev) => prev + 1);
    setLocalAiToken('');
    localAiTokenRef.current = '';
    setAiReviewResetEpoch((prev) => prev + 1);
    resetComplaintPrivacyAndScrubDrafts();
    setQuickHidden(true);
  }

  function handleToggleReleaseMessage(messageId: string) {
    setReleasedMessageIds((prev) => {
      const next = new Set(prev);
      if (next.has(messageId)) {
        next.delete(messageId);
      } else {
        next.add(messageId);
      }
      return next;
    });
  }

  function handleAddDemoMessage(draft: NewDemoMessageDraft) {
    const now = new Date().toISOString();
    const existingForThread = inboxMessagesRef.current.find(
      (m) => m.threadId === draft.threadId && m.direction === 'incoming'
    );
    const accountId =
      draft.direction === 'outgoing'
        ? 'acc-meera'
        : draft.threadId === 'thr-new-test'
          ? TEST_SENDER_ACCOUNT.id
          : existingForThread?.accountId ?? TEST_SENDER_ACCOUNT.id;

    const newMsg: Message = {
      id: `msg-user-${Date.now()}`,
      accountId,
      threadId: draft.threadId,
      direction: draft.direction,
      text: draft.text,
      language: draft.language,
      claimedAt: now,
      importedAt: now,
      mediaIds: [],
      replyToId: null,
      analysisStatus: 'not_analysed',
      triageAction: null,
      isSimulated: true,
    };

    setInboxMessages((prev) => [...prev, newMsg]);
    setInboxViewState((prev) => ({
      ...prev,
      searchQuery: '',
      languageFilter: 'all',
      selectedThreadId: draft.threadId,
      mobileView: 'reader',
    }));
  }

  function handleToggleSaveMessage(messageId: string) {
    const msg = inboxMessagesRef.current.find((m) => m.id === messageId);
    void enqueueCaseMutation((latestIncident, latestAttached) => {
      const exists = latestIncident.messageIds.includes(messageId);
      const nextMessageIds = exists
        ? latestIncident.messageIds.filter((id) => id !== messageId)
        : [...latestIncident.messageIds, messageId];

      const nextIncident: Incident = {
        ...latestIncident,
        messageIds: nextMessageIds,
        mediaIds: deriveMediaIds(nextMessageIds, inboxMessagesRef.current),
        accountIds: deriveAccountIds(nextMessageIds, inboxMessagesRef.current),
        updatedAt: new Date().toISOString(),
      };

      return {
        nextIncident,
        nextAttached: latestAttached,
        appendDraft: {
          entryType: exists ? 'remove_message' : 'add_message',
          targetId: messageId,
          claimedAt: msg?.claimedAt ?? null,
          payload: exists
            ? {
                reason:
                  'Removed from active case view (append-only entry preserved).',
              }
            : {
                accountId: msg?.accountId ?? '',
                text: msg?.text ?? '',
                language: msg?.language ?? 'en',
              },
        },
        successLabel: exists
          ? 'Removed message from case.'
          : 'Saved message to case.',
        undoAction: () => {
          void enqueueCaseMutation((currIncident, currAttached) => {
            const hasNow = currIncident.messageIds.includes(messageId);
            // Toggle back cleanly from latest state without overwriting concurrent edits
            if (exists === hasNow) {
              return null;
            }
            const restoredIds = exists
              ? [...currIncident.messageIds, messageId]
              : currIncident.messageIds.filter((id) => id !== messageId);
            return {
              nextIncident: {
                ...currIncident,
                messageIds: restoredIds,
                mediaIds: deriveMediaIds(restoredIds, inboxMessagesRef.current),
                accountIds: deriveAccountIds(
                  restoredIds,
                  inboxMessagesRef.current
                ),
                updatedAt: new Date().toISOString(),
              },
              nextAttached: currAttached,
              appendDraft: {
                entryType: exists ? 'add_message' : 'remove_message',
                targetId: messageId,
                claimedAt: msg?.claimedAt ?? null,
                payload: {
                  reason: 'Undo action recorded as new append-only entry.',
                },
              },
              successLabel: 'Undid last case change.',
            };
          });
        },
      };
    });
  }

  function handleRemoveMessageFromCase(messageId: string) {
    const msg = inboxMessagesRef.current.find((m) => m.id === messageId);
    void enqueueCaseMutation((latestIncident, latestAttached) => {
      if (!latestIncident.messageIds.includes(messageId)) {
        return null;
      }
      const nextMessageIds = latestIncident.messageIds.filter(
        (id) => id !== messageId
      );
      const nextIncident: Incident = {
        ...latestIncident,
        messageIds: nextMessageIds,
        mediaIds: deriveMediaIds(nextMessageIds, inboxMessagesRef.current),
        accountIds: deriveAccountIds(nextMessageIds, inboxMessagesRef.current),
        updatedAt: new Date().toISOString(),
      };

      return {
        nextIncident,
        nextAttached: latestAttached,
        appendDraft: {
          entryType: 'remove_message',
          targetId: messageId,
          claimedAt: msg?.claimedAt ?? null,
          payload: {
            reason:
              'Removed from active case view (append-only entry preserved).',
          },
        },
        successLabel: 'Removed message from case.',
        undoAction: () => {
          void enqueueCaseMutation((currIncident, currAttached) => {
            if (currIncident.messageIds.includes(messageId)) {
              return null;
            }
            const restoredIds = [...currIncident.messageIds, messageId];
            return {
              nextIncident: {
                ...currIncident,
                messageIds: restoredIds,
                mediaIds: deriveMediaIds(restoredIds, inboxMessagesRef.current),
                accountIds: deriveAccountIds(
                  restoredIds,
                  inboxMessagesRef.current
                ),
                updatedAt: new Date().toISOString(),
              },
              nextAttached: currAttached,
              appendDraft: {
                entryType: 'add_message',
                targetId: messageId,
                claimedAt: msg?.claimedAt ?? null,
                payload: {
                  reason: 'Undo action recorded as new append-only entry.',
                },
              },
              successLabel: 'Undid last case change.',
            };
          });
        },
      };
    });
  }

  function handleUpdateUserNote(nextNote: string) {
    let previousNote = incidentRef.current.userNote;
    void enqueueCaseMutation((latestIncident, latestAttached) => {
      previousNote = latestIncident.userNote;
      return {
        nextIncident: {
          ...latestIncident,
          userNote: nextNote,
          updatedAt: new Date().toISOString(),
        },
        nextAttached: latestAttached,
        successLabel: 'Updated your private note.',
        undoAction: () => {
          void enqueueCaseMutation((currIncident, currAttached) => ({
            nextIncident: {
              ...currIncident,
              userNote: previousNote,
              updatedAt: new Date().toISOString(),
            },
            nextAttached: currAttached,
            successLabel: 'Restored previous private note.',
          }));
        },
      };
    });
  }

  function handleResetDemoData() {
    planeRef.current?.cancelFlight();
    setInboxMessages(DEMO_MESSAGES);
    inboxMessagesRef.current = DEMO_MESSAGES;
    setInboxViewState(INITIAL_INBOX_VIEW_STATE);
    setReleasedMessageIds(new Set());
    releasedMessageIdsRef.current = new Set();
    hasRevealedDetailRef.current = false;
    setMaskResetEpoch((prev) => prev + 1);
    setComplaintOptions(INITIAL_COMPLAINT_OPTIONS);
    setComplaintDrafts({ platformDraft: null, cybercrimeDraft: null });
    setLocalAiToken('');
    localAiTokenRef.current = '';
    setAiReviewResetEpoch((prev) => prev + 1);
    setDemoResetEpoch((prev) => prev + 1);
    setUndoState(null);
    // Only reset in-memory Case state when no encrypted IndexedDB vault exists.
    if (!vaultInit) {
      const freshIncident = DEMO_INCIDENTS[0]!;
      setIncident(freshIncident);
      incidentRef.current = freshIncident;
      setAttachedMediaHashes({});
      attachedRef.current = {};
    }
  }

  function handleRestoreDemoCase() {
    let previousIds = incidentRef.current.messageIds;
    void enqueueCaseMutation((latestIncident, latestAttached) => {
      previousIds = latestIncident.messageIds;
      const restoredIds = DEMO_INCIDENTS[0]!.messageIds;
      return {
        nextIncident: {
          ...latestIncident,
          messageIds: restoredIds,
          mediaIds: deriveMediaIds(restoredIds, inboxMessagesRef.current),
          accountIds: deriveAccountIds(restoredIds, inboxMessagesRef.current),
          updatedAt: new Date().toISOString(),
        },
        nextAttached: latestAttached,
        successLabel: 'Restored demo messages to the case.',
        undoAction: () => {
          void enqueueCaseMutation((currIncident, currAttached) => ({
            nextIncident: {
              ...currIncident,
              messageIds: previousIds,
              mediaIds: deriveMediaIds(previousIds, inboxMessagesRef.current),
              accountIds: deriveAccountIds(
                previousIds,
                inboxMessagesRef.current
              ),
              updatedAt: new Date().toISOString(),
            },
            nextAttached: currAttached,
            successLabel: 'Undid restore.',
          }));
        },
      };
    });
  }

  if (quickHidden) {
    return (
      <main
        className="app-main"
        style={{ maxWidth: '720px', margin: '0 auto', padding: '32px 20px' }}
        aria-label="Notes"
      >
        <h1 style={{ marginBottom: '12px' }}>Notes</h1>
        <label htmlFor="quick-hide-scratch" className="sr-only">
          Personal notes
        </label>
        <textarea
          id="quick-hide-scratch"
          className="field-input"
          rows={10}
          style={{ width: '100%' }}
          placeholder="Shopping list, reminders, or notes..."
        />
        <div className="mt-4">
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            onClick={() => setQuickHidden(false)}
          >
            Return
          </button>
        </div>
      </main>
    );
  }

  return (
    <>
      {view === 'intro' ? (
        <IntroScreen
          isLight={isLight}
          isAuthenticated={isAuthenticated}
          switchRef={switchRef}
          onToggleClick={handleSwitchClick}
          onSkipToInbox={() => handleNavigate('inbox')}
          onOpenAuth={onOpenAuth}
          user={user}
          onSignOut={onSignOut}
          onReady={() => setOpeningSceneReady(true)}
        />
      ) : (
        <AppShell
          activeScreen={
            view === 'verify' || view === 'demo'
              ? 'evidence'
              : view === 'complaint' ||
                  view === 'graph' ||
                  view === 'ai-review'
                ? 'case'
                : view
          }
          onSelectScreen={handleNavigate}
          onOpenIntro={() => handleNavigate('intro')}
          threadCount={threadCount}
          caseMessageCount={incident.messageIds.length}
          evidenceCount={evidenceRecords.length}
          isLight={isLight}
          switchRef={switchRef}
          onToggleClick={handleSwitchClick}
          user={user}
          onSignOut={onSignOut}
        >
          <div
            style={{
              paddingBottom:
                view === 'inbox' ||
                view === 'case' ||
                view === 'evidence' ||
                view === 'complaint' ||
                view === 'graph' ||
                view === 'ai-review' ||
                view === 'demo'
                  ? 'calc(104px + env(safe-area-inset-bottom, 0px))'
                  : undefined,
            }}
          >
          {view === 'inbox' && (
            <InboxScreen
              accounts={allAccounts}
              messages={inboxMessages}
              media={DEMO_MEDIA}
              savedMessageIds={incident.messageIds}
              viewState={inboxViewState}
              onViewStateChange={setInboxViewState}
              onToggleSaveMessage={handleToggleSaveMessage}
              detectionResults={detectionResults}
              detectionMeta={detectionMeta}
              releasedMessageIds={releasedMessageIds}
              onToggleReleaseMessage={handleToggleReleaseMessage}
              onAddDemoMessage={handleAddDemoMessage}
              maskResetEpoch={maskResetEpoch}
              onDetailRevealChange={handleDetailRevealChange}
            />
          )}

          {view === 'case' && (
            <CaseScreen
              incident={incident}
              accounts={allAccounts}
              messages={inboxMessages}
              media={DEMO_MEDIA}
              onRemoveMessage={handleRemoveMessageFromCase}
              onUpdateUserNote={handleUpdateUserNote}
              onGoToInbox={() => handleNavigate('inbox')}
              onRestoreDemoCase={handleRestoreDemoCase}
              onOpenComplaintHelper={() => handleNavigate('complaint')}
              onOpenAttackGraph={() => handleNavigate('graph')}
              onOpenAiReview={() => handleNavigate('ai-review')}
              detectionResults={detectionResults}
              releasedMessageIds={releasedMessageIds}
              onToggleReleaseMessage={handleToggleReleaseMessage}
              maskResetEpoch={maskResetEpoch}
              demoResetEpoch={demoResetEpoch}
              onDetailRevealChange={handleDetailRevealChange}
              accountLinks={accountLinks}
            />
          )}

          {view === 'evidence' && (
            <EvidenceScreen
              records={evidenceRecords}
              accounts={allAccounts}
              messages={inboxMessages}
              media={DEMO_MEDIA}
              detectionResults={detectionResults}
              releasedMessageIds={releasedMessageIds}
              onToggleReleaseMessage={handleToggleReleaseMessage}
              maskResetEpoch={maskResetEpoch}
              onDetailRevealChange={handleDetailRevealChange}
              vault={{
                initialized: vaultInit,
                unlocked: Boolean(vaultKey),
                integrityFailed: vaultIntegrityFailed,
                busy: vaultBusy,
                statusMessage: vaultStatus,
                errorMessage: vaultError,
                signerFingerprint: signingKeyPair?.fingerprint ?? null,
                sealedEntries,
                verification,
                receiptStatus: receiptRow?.status ?? null,
                receiptServerTime: receiptRow?.receipt?.serverTime ?? null,
                receiptError,
                onSetupVault: handleSetupVault,
                onUnlockVault: handleUnlockVault,
                onLockVault: handleLockVault,
                onResetVault: handleResetVault,
                onSealChain: handleSealChain,
                onRetryTimestamp: handleRetryTimestamp,
                onExportEncryptedPack: handleExportEncryptedPack,
                onAttachRealMediaFile: handleAttachRealMediaFile,
                onOpenVerifier: () => handleNavigate('verify'),
                onOpenDemo: () => handleNavigate('demo'),
              }}
            />
          )}

          {view === 'verify' && (
            <VerifierScreen
              onBackToEvidence={() => handleNavigate('evidence')}
            />
          )}

          {view === 'complaint' && (
            <ComplaintScreen
              incident={incident}
              accounts={allAccounts}
              messages={inboxMessages}
              detectionResults={detectionResults}
              options={complaintOptions}
              onOptionsChange={setComplaintOptions}
              draftState={complaintDrafts}
              onDraftStateChange={setComplaintDrafts}
              onBackToCase={() => handleNavigate('case')}
            />
          )}

          {view === 'graph' && (
            <AttackGraphScreen
              incident={incident}
              accounts={allAccounts}
              messages={inboxMessages}
              media={DEMO_MEDIA}
              accountLinks={accountLinks}
              detectionResults={detectionResults}
              releasedMessageIds={releasedMessageIds}
              maskResetEpoch={maskResetEpoch}
              onDetailRevealChange={handleDetailRevealChange}
              onBackToCase={() => handleNavigate('case')}
            />
          )}

          {view === 'ai-review' && (
            <AiReviewScreen
              incident={incident}
              accounts={allAccounts}
              messages={inboxMessages}
              detectionResults={detectionResults}
              localToken={localAiToken}
              onLocalTokenChange={setLocalAiToken}
              resetEpoch={aiReviewResetEpoch}
              onBackToCase={() => handleNavigate('case')}
            />
          )}

          {view === 'demo' && (
            <DemoScreen
              accounts={allAccounts}
              messages={inboxMessages}
              accountLinks={accountLinks}
              vaultInitialized={vaultInit}
              vaultUnlocked={Boolean(vaultKey)}
              sealedRecordCount={sealedEntries.length}
              resetEpoch={demoResetEpoch}
              onResetDemoData={handleResetDemoData}
              onOpenInbox={() => handleNavigate('inbox')}
              onOpenCase={() => handleNavigate('case')}
              onOpenAttackGraph={() => handleNavigate('graph')}
              onOpenEvidence={() => handleNavigate('evidence')}
              onOpenVerifier={() => handleNavigate('verify')}
            />
          )}

          {undoState && (
            <div
              className="undo-bar"
              role="status"
              aria-live="polite"
              style={{
                left: '16px',
                right: '16px',
                bottom: 'calc(108px + env(safe-area-inset-bottom, 0px))',
              }}
            >
              <span>{undoState.label}</span>
              <div className="flex items-center gap-2">
                {undoState.restore && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={undoState.restore}
                  >
                    Undo
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
                  onClick={() => setUndoState(null)}
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}
          </div>

          {(view === 'inbox' ||
            view === 'case' ||
            view === 'evidence' ||
            view === 'complaint' ||
            view === 'graph' ||
            view === 'ai-review' ||
            view === 'demo') && (
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={handleQuickHide}
              style={{
                position: 'fixed',
                left: '16px',
                bottom: 'calc(24px + env(safe-area-inset-bottom, 0px))',
                zIndex: 25,
                backgroundColor: 'var(--surface)',
                border: '1px solid var(--line)',
              }}
            >
              Quick hide
            </button>
          )}
        </AppShell>
      )}

      <FlyingPlaneController
        ref={planeRef}
        isLight={isLight}
        onToggleTheme={handleToggleTheme}
        switchRef={switchRef}
        mode={view === 'intro' ? 'intro' : 'app'}
      />

      {showOpeningLoader && (
        <VyraLoader
          variant="screen"
          isReady={openingSceneReady}
          label="Preparing your private space on this device"
          onExited={() => setShowOpeningLoader(false)}
        />
      )}
    </>
  );
}

export function App(props: AppProps = {}) {
  const shouldRequireAuth =
    props.requireAuthOverride ??
    (import.meta.env.MODE !== 'test' && isFirebaseConfigured);
  const [user, setUser] = useState<User | null>(null);
  const [authMode, setAuthMode] = useState<AuthMode | null>(null);
  const [requestedView, setRequestedView] = useState<AppView | null>(null);

  useEffect(() => {
    if (!shouldRequireAuth || !firebaseAuth) {
      return;
    }

    return onAuthStateChanged(firebaseAuth, (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        setAuthMode(null);
      }
    });
  }, [shouldRequireAuth]);

  if (shouldRequireAuth && authMode && !user) {
    return <AuthScreen initialMode={authMode} />;
  }

  return (
    <AuthenticatedApp
      {...props}
      isAuthenticated={!shouldRequireAuth || Boolean(user)}
      user={user}
      onRequireAuth={(nextView) => {
        setRequestedView(nextView);
        setAuthMode('sign-in');
      }}
      onOpenAuth={(mode) => {
        setRequestedView(null);
        setAuthMode(mode);
      }}
      onSignOut={async () => {
        if (firebaseAuth) {
          await signOut(firebaseAuth);
        }
      }}
      requestedView={requestedView}
    />
  );
}
