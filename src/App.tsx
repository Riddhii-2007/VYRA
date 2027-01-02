import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type LazyExoticComponent,
} from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { AppShell } from './components/AppShell';
import { ScreenErrorBoundary } from './components/ScreenErrorBoundary';
import { OfflineBanner } from './components/OfflineBanner';
import { VyraLoader } from './components/VyraLoader';
import {
  registerServiceWorker,
  type ServiceWorkerController,
} from './offline/registerServiceWorker';
import { useOfflineStatus } from './offline/useOfflineStatus';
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
import type {
  Account,
  EvidenceRecord,
  Incident,
  MediaItem,
  Message,
  ScreenId,
} from './types/domain';
import { RuleDetectionClient } from './detection/workerClient';
import { reconcileRuleAndAiFindings } from './detection/aiCooperation';
import type {
  AiRuntimeKind,
  AiSignalFinding,
  OnDeviceAiStatus,
} from './detection/aiSignal';
import { MlWorkerClient } from './detection/mlWorkerClient';
import type { MessageDetectionResult } from './detection/types';
import { computeAccountLinks } from './linking/accountLinker';
import {
  buildImageReuseMap,
  toRealImageHashRecords,
  tryComputeBlobDHash,
} from './linking/imageReuse';
import type { StoredManipulationCheck } from './media/imageForensics';
import { tryAnalyseImageManipulation } from './media/imageManipulationClient';
import type { AccountLink } from './linking/types';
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
  buildPersistedCaseState,
  commitCaseWriteTransaction,
  encryptMediaBlobRow,
  getCaseLiveSnapshots,
  getRawEncryptedMediaBlob,
  initializeVault,
  isPersistableNonSimulatedAccount,
  isPersistableNonSimulatedMessage,
  isVaultInitialized,
  listEncryptedMediaBlobIdsForCase,
  loadAndVerifyEncryptedMediaBlob,
  loadEncryptedCaseState,
  loadEncryptedChainEntries,
  loadLatestReceipt,
  loadSignedSummary,
  normalizePersistedCaseState,
  pruneUnreferencedSnapshots,
  resetLocalVault,
  resolveMessageProvenance,
  saveEncryptedCaseState,
  saveLatestReceipt,
  toPersistedLiveAccountSnapshot,
  toPersistedLiveMessageSnapshot,
  unlockVault,
  type EncryptedMediaBlobRow,
  type PersistedCaseState,
  type PersistedLiveAccountSnapshot,
  type PersistedLiveMessageSnapshot,
  type StoredReceiptRow,
} from './storage/evidenceDb';
import { requestChainTimestamp } from './services/timestampClient';
import {
  fetchTelegramImageBytes,
  fetchTelegramRelayStatus,
  mapTelegramMessageToDomain,
  pollTelegramMessages,
  type TelegramImageAttachmentMeta,
} from './services/telegramClient';
import type { LiveImagePreviewState } from './components/AttachmentCard';
import {
  ImageSafetyError,
  MAX_IMAGE_BYTES,
  detectImageMimeFromBytes,
  reencodeImageForPreview,
} from './utils/imageSafety';
import { importChatExportFile } from './utils/chatExportImport';
import { IntroScreen } from './screens/IntroScreen';
import {
  INITIAL_INBOX_VIEW_STATE,
  InboxScreen,
  type InboxViewState,
  type NewDemoMessageDraft,
} from './screens/InboxScreen';
import type { StoredMediaPreviewState } from './screens/EvidenceScreen';
import type { ComplaintDraftState } from './screens/ComplaintScreen';

const LAZY_SCREEN_LOADERS = {
  case: () =>
    import('./screens/CaseScreen').then((m) => ({ default: m.CaseScreen })),
  evidence: () =>
    import('./screens/EvidenceScreen').then((m) => ({
      default: m.EvidenceScreen,
    })),
  verify: () =>
    import('./screens/VerifierScreen').then((m) => ({
      default: m.VerifierScreen,
    })),
  complaint: () =>
    import('./screens/ComplaintScreen').then((m) => ({
      default: m.ComplaintScreen,
    })),
  graph: () =>
    import('./screens/AttackGraphScreen').then((m) => ({
      default: m.AttackGraphScreen,
    })),
  'ai-review': () =>
    import('./screens/AiReviewScreen').then((m) => ({
      default: m.AiReviewScreen,
    })),
  demo: () =>
    import('./screens/DemoScreen').then((m) => ({ default: m.DemoScreen })),
  auth: () =>
    import('./auth/AuthScreen').then((m) => ({ default: m.AuthScreen })),
} as const;

type LazySecondaryView = Exclude<keyof typeof LAZY_SCREEN_LOADERS, 'auth'>;

function isLazySecondaryView(view: AppView): view is LazySecondaryView {
  return (
    view === 'case' ||
    view === 'evidence' ||
    view === 'verify' ||
    view === 'complaint' ||
    view === 'graph' ||
    view === 'ai-review' ||
    view === 'demo'
  );
}

const lazyScreenCache = new Map<
  keyof typeof LAZY_SCREEN_LOADERS,
  LazyExoticComponent<ComponentType<any>>
>();

function getOrCreateLazyScreen(
  key: keyof typeof LAZY_SCREEN_LOADERS
): LazyExoticComponent<ComponentType<any>> {
  const existing = lazyScreenCache.get(key);
  if (existing) {
    return existing;
  }
  const loader = LAZY_SCREEN_LOADERS[key] as () => Promise<{
    default: ComponentType<any>;
  }>;
  const created = lazy(loader);
  lazyScreenCache.set(key, created);
  return created;
}

function resetLazyScreen(key: keyof typeof LAZY_SCREEN_LOADERS): void {
  const loader = LAZY_SCREEN_LOADERS[key] as () => Promise<{
    default: ComponentType<any>;
  }>;
  lazyScreenCache.set(key, lazy(loader));
}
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

type AttachedMediaMap = PersistedCaseState['attachedMediaHashes'];

interface CaseMutationPlan {
  nextIncident: Incident;
  nextAttached: AttachedMediaMap;
  nextCases?: Incident[];
  nextActiveCaseId?: string;
  nextSavedLiveMessages?: Record<string, PersistedLiveMessageSnapshot>;
  nextSavedLiveAccounts?: Record<string, PersistedLiveAccountSnapshot>;
  encryptedMediaBlob?: EncryptedMediaBlobRow;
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
        isSimulated: msg.isSimulated,
        provenanceLevel: resolveMessageProvenance(msg),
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
        provenanceLevel: 'SIMULATED_CAPTURE',
      };
    })
    .filter((rec): rec is EvidenceRecord => rec !== null);

  const realAttachedRecords: EvidenceRecord[] = Object.entries(
    attachedMediaHashes
  )
    .filter(([, info]) => !info.incidentId || info.incidentId === incident.id)
    .map(([id, info]) => ({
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
      provenanceLevel: info.provenanceLevel ?? 'USER_SUBMITTED',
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
  const [lazyVersions, setLazyVersions] = useState<
    Partial<Record<LazySecondaryView, number>>
  >({});

  function handleRetryLazyScreen(key: LazySecondaryView) {
    resetLazyScreen(key);
    setLazyVersions((prev) => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }));
  }

  const activeLazyView = isLazySecondaryView(view) ? view : null;
  const activeLazyVersion = activeLazyView
    ? (lazyVersions[activeLazyView] ?? 0)
    : 0;
  const CaseScreen = getOrCreateLazyScreen('case');
  const EvidenceScreen = getOrCreateLazyScreen('evidence');
  const VerifierScreen = getOrCreateLazyScreen('verify');
  const ComplaintScreen = getOrCreateLazyScreen('complaint');
  const AttackGraphScreen = getOrCreateLazyScreen('graph');
  const AiReviewScreen = getOrCreateLazyScreen('ai-review');
  const DemoScreen = getOrCreateLazyScreen('demo');
  const [showOpeningLoader, setShowOpeningLoader] = useState(
    () => import.meta.env.MODE !== 'test'
  );
  const [openingSceneReady, setOpeningSceneReady] = useState(false);
  const [cases, setCases] = useState<Incident[]>(() => [DEMO_INCIDENTS[0]!]);
  const [activeCaseId, setActiveCaseId] = useState<string>(
    () => DEMO_INCIDENTS[0]!.id
  );
  const [savedLiveMessages, setSavedLiveMessages] = useState<
    Record<string, PersistedLiveMessageSnapshot>
  >({});
  const [savedLiveAccounts, setSavedLiveAccounts] = useState<
    Record<string, PersistedLiveAccountSnapshot>
  >({});
  const incident = useMemo(
    () => cases.find((c) => c.id === activeCaseId) ?? cases[0] ?? DEMO_INCIDENTS[0]!,
    [cases, activeCaseId]
  );
  const [inboxViewState, setInboxViewState] = useState<InboxViewState>(
    INITIAL_INBOX_VIEW_STATE
  );
  const [undoState, setUndoState] = useState<UndoState | null>(null);
  const [inboxMessages, setInboxMessages] = useState<Message[]>(DEMO_MESSAGES);
  const [importedChatMessages, setImportedChatMessages] = useState<Message[]>([]);
  const [importedChatAccounts, setImportedChatAccounts] = useState<Account[]>([]);
  const [chatImportBusy, setChatImportBusy] = useState(false);
  const [chatImportError, setChatImportError] = useState<string | null>(null);
  const [chatImportStatus, setChatImportStatus] = useState<string | null>(null);
  const [chatImportWarnings, setChatImportWarnings] = useState<string[]>([]);
  const [detectionResults, setDetectionResults] = useState<
    Map<string, MessageDetectionResult>
  >(() => new Map());
  const mlClientRef = useRef<MlWorkerClient | null>(null);
  const [mlStatus, setMlStatus] = useState<OnDeviceAiStatus>('not_downloaded');
  const [mlRuntime, setMlRuntime] = useState<AiRuntimeKind>('none');
  const [mlProgress, setMlProgress] = useState(0);
  const [mlError, setMlError] = useState<string | null>(null);
  const [mlLastLoadMs, setMlLastLoadMs] = useState<number | null>(null);
  const [aiFindings, setAiFindings] = useState<Record<string, AiSignalFinding>>({});

  useEffect(() => {
    return () => {
      mlClientRef.current?.dispose();
      mlClientRef.current = null;
    };
  }, []);

  async function handleEnableOnDeviceAi() {
    setMlError(null);
    setMlProgress(0);
    if (!mlClientRef.current) {
      mlClientRef.current = new MlWorkerClient({
        onStatusChange: (status, runtime) => {
          setMlStatus(status);
          setMlRuntime(runtime);
        },
      });
    }
    const res = await mlClientRef.current.load({
      preferWebGpu: true,
      onProgress: (p) => {
        if (p.progress > 0) {
          setMlProgress(p.progress);
        }
      },
    });
    if (res.ok) {
      setMlLastLoadMs(res.loadMs ?? null);
      setMlProgress(100);
    } else if (res.error && mlClientRef.current.getStatus() === 'error') {
      setMlError(res.error);
    }
  }

  function handleCancelOnDeviceAi() {
    mlClientRef.current?.cancelLoad();
    setMlProgress(0);
    setMlError(null);
  }

  function handleDisableOnDeviceAi() {
    mlClientRef.current?.dispose();
    mlClientRef.current = null;
    setAiFindings({});
    setMlProgress(0);
    setMlLastLoadMs(null);
    setMlError(null);
    setMlStatus('not_downloaded');
    setMlRuntime('none');
  }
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
  const isOnline = useOfflineStatus();
  const [swUpdateAvailable, setSwUpdateAvailable] = useState(false);
  const swControllerRef = useRef<ServiceWorkerController | null>(null);

  useEffect(() => {
    const controller = registerServiceWorker({
      onStatusChange: (status) => {
        if (status === 'update_available') {
          setSwUpdateAvailable(true);
        }
      },
    });
    swControllerRef.current = controller;
    return () => {
      controller.dispose();
      swControllerRef.current = null;
    };
  }, []);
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

  // Live Telegram test-bot relay state (memory only; never stored in browser storage)
  const [telegramToken, setTelegramToken] = useState('');
  const [telegramConnected, setTelegramConnected] = useState(false);
  const [telegramBusy, setTelegramBusy] = useState(false);
  const [telegramError, setTelegramError] = useState<string | null>(null);
  const [telegramJoinLink, setTelegramJoinLink] = useState<string | null>(null);
  const [telegramBotUsername, setTelegramBotUsername] = useState<string | null>(
    null
  );
  const [liveMessages, setLiveMessages] = useState<Message[]>([]);
  const [liveAccounts, setLiveAccounts] = useState<Account[]>([]);
  const [liveMediaItems, setLiveMediaItems] = useState<MediaItem[]>([]);
  const [liveMediaMeta, setLiveMediaMeta] = useState<
    Record<string, TelegramImageAttachmentMeta>
  >({});
  const [liveMediaPreviews, setLiveMediaPreviews] = useState<
    Record<string, LiveImagePreviewState>
  >({});
  const [importingMediaId, setImportingMediaId] = useState<string | null>(null);
  const importingMediaIdsRef = useRef<Set<string>>(new Set());
  const [liveMediaImportErrors, setLiveMediaImportErrors] = useState<
    Record<string, string>
  >({});
  const [availableEncryptedMediaIds, setAvailableEncryptedMediaIds] = useState<
    Set<string>
  >(() => new Set());
  const [storedMediaPreviews, setStoredMediaPreviews] = useState<
    Record<string, StoredMediaPreviewState>
  >({});

  function clearStoredMediaPreviews() {
    setStoredMediaPreviews((prev) => {
      for (const entry of Object.values(prev)) {
        if (entry?.dataUrl?.startsWith('blob:')) {
          URL.revokeObjectURL(entry.dataUrl);
        }
      }
      return {};
    });
  }

  useEffect(() => {
    return () => {
      clearStoredMediaPreviews();
    };
  }, []);
  const [dismissedLeadIds, setDismissedLeadIds] = useState<Set<string>>(
    () => new Set()
  );
  const telegramTokenRef = useRef('');
  const telegramAfterUpdateIdRef = useRef(0);
  telegramTokenRef.current = telegramToken;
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
  useEffect(() => {
    if (!vaultKey) {
      setAvailableEncryptedMediaIds(new Set());
      clearStoredMediaPreviews();
      return;
    }
    let cancelled = false;
    void listEncryptedMediaBlobIdsForCase(activeCaseId).then((ids) => {
      if (!cancelled) {
        setAvailableEncryptedMediaIds(ids);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [vaultKey, activeCaseId]);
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
  const casesRef = useRef<Incident[]>(cases);
  const activeCaseIdRef = useRef<string>(activeCaseId);
  const savedLiveMessagesRef =
    useRef<Record<string, PersistedLiveMessageSnapshot>>(savedLiveMessages);
  const savedLiveAccountsRef =
    useRef<Record<string, PersistedLiveAccountSnapshot>>(savedLiveAccounts);
  const incidentRef = useRef<Incident>(incident);
  const attachedRef = useRef<AttachedMediaMap>(attachedMediaHashes);
  const vaultKeyRef = useRef<CryptoKey | null>(vaultKey);
  const signingPairRef = useRef<DeviceSigningKeyPair | null>(signingKeyPair);
  const vaultIntegrityFailedRef = useRef<boolean>(vaultIntegrityFailed);

  sealedEntriesRef.current = sealedEntries;
  casesRef.current = cases;
  activeCaseIdRef.current = activeCaseId;
  savedLiveMessagesRef.current = savedLiveMessages;
  savedLiveAccountsRef.current = savedLiveAccounts;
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

  // Visible unsaved live messages require an active authenticated relay token in memory.
  const visibleLiveMessages = useMemo(
    () =>
      telegramConnected && telegramToken.trim().length > 0 ? liveMessages : [],
    [telegramConnected, telegramToken, liveMessages]
  );

  const visibleLiveAccounts = useMemo(
    () =>
      telegramConnected && telegramToken.trim().length > 0 ? liveAccounts : [],
    [telegramConnected, telegramToken, liveAccounts]
  );

  // Saved live snapshots are scoped strictly to the active case and cleared while locked.
  const activeCaseSnapshots = useMemo(
    () => getCaseLiveSnapshots(savedLiveMessages, savedLiveAccounts, incident),
    [savedLiveMessages, savedLiveAccounts, incident]
  );

  const combinedMessages = useMemo(() => {
    const seen = new Set<string>();
    const merged: Message[] = [];
    for (const msg of [
      ...inboxMessages,
      ...activeCaseSnapshots.messages,
      ...importedChatMessages,
      ...visibleLiveMessages,
    ]) {
      if (!seen.has(msg.id)) {
        seen.add(msg.id);
        merged.push(msg);
      }
    }
    return merged;
  }, [
    inboxMessages,
    activeCaseSnapshots.messages,
    importedChatMessages,
    visibleLiveMessages,
  ]);

  const combinedMessagesRef = useRef<Message[]>(combinedMessages);
  combinedMessagesRef.current = combinedMessages;

  useEffect(() => {
    const client = detectionClientRef.current;
    if (!client) {
      return;
    }
    let cancelled = false;
    setDetectionMeta((prev) => ({ ...prev, busy: true }));
    void client.analyze(combinedMessages).then((batch) => {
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
  }, [combinedMessages]);

  useEffect(() => {
    const client = mlClientRef.current;
    if (!client || mlStatus !== 'ready') {
      return;
    }
    const incoming = combinedMessages
      .filter((m) => m.direction === 'incoming' && m.text.trim().length > 0)
      .map((m) => ({ id: m.id, text: m.text }));
    if (incoming.length === 0) {
      return;
    }
    let cancelled = false;
    void client.scoreBatch(incoming).then((batch) => {
      if (!cancelled) {
        setAiFindings(batch);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [combinedMessages, mlStatus]);

  const reconciledDetectionResults = useMemo(() => {
    if (mlStatus !== 'ready' || Object.keys(aiFindings).length === 0) {
      return detectionResults;
    }
    const msgById = new Map(combinedMessages.map((m) => [m.id, m]));
    const next = new Map<string, MessageDetectionResult>();
    for (const [id, ruleResult] of detectionResults) {
      const finding = aiFindings[id];
      if (!finding) {
        next.set(id, ruleResult);
        continue;
      }
      const msgText = msgById.get(id)?.text;
      next.set(id, reconcileRuleAndAiFindings(ruleResult, finding, msgText).result);
    }
    return next;
  }, [detectionResults, aiFindings, mlStatus, combinedMessages]);

  const allAccounts = useMemo(() => {
    const needsTestSender = combinedMessages.some(
      (m) => m.accountId === TEST_SENDER_ACCOUNT.id
    );
    const base = needsTestSender
      ? [...DEMO_ACCOUNTS, TEST_SENDER_ACCOUNT]
      : DEMO_ACCOUNTS;
    const extras = [
      ...activeCaseSnapshots.accounts,
      ...importedChatAccounts,
      ...visibleLiveAccounts,
    ];
    if (extras.length === 0) {
      return base;
    }
    const existingIds = new Set(base.map((a) => a.id));
    const uniqueExtras: Account[] = [];
    for (const acc of extras) {
      if (!existingIds.has(acc.id)) {
        existingIds.add(acc.id);
        uniqueExtras.push(acc);
      }
    }
    return [...base, ...uniqueExtras];
  }, [
    combinedMessages,
    activeCaseSnapshots.accounts,
    importedChatAccounts,
    visibleLiveAccounts,
  ]);

  const allAccountsRef = useRef<Account[]>(allAccounts);
  allAccountsRef.current = allAccounts;

  const threadCount = useMemo(
    () => new Set(combinedMessages.map((m) => m.threadId)).size,
    [combinedMessages]
  );

  const evidenceRecords = useMemo(
    () =>
      buildEvidenceRecordsFromIncident(
        incident,
        attachedMediaHashes,
        combinedMessages
      ),
    [incident, attachedMediaHashes, combinedMessages]
  );

  const realImageHashes = useMemo(
    () => toRealImageHashRecords(attachedMediaHashes),
    [attachedMediaHashes]
  );

  // Combine placeholder demo media, active Telegram media, and real persisted
  // uploads scoped to the active case so Case, Evidence, and Attack Graph share
  // one consistent media list.
  const caseMediaItems = useMemo<MediaItem[]>(() => {
    const byId = new Map<string, MediaItem>();
    for (const item of DEMO_MEDIA) {
      byId.set(item.id, item);
    }
    if (telegramConnected && telegramToken.trim().length > 0) {
      for (const item of liveMediaItems) {
        byId.set(item.id, item);
      }
    }
    for (const [id, info] of Object.entries(attachedMediaHashes)) {
      if (info.incidentId && info.incidentId !== incident.id) {
        continue;
      }
      if (!byId.has(id)) {
        byId.set(id, {
          id,
          fileName: info.fileName,
          mimeType: 'image/*',
          sizeBytes: info.sizeBytes,
          width: 0,
          height: 0,
          placeholderLabel:
            info.provenanceLevel === 'IMPORTED_EXPORT'
              ? 'Imported image evidence'
              : 'Uploaded image evidence',
          description: 'Real image attached locally to this case.',
          createdAt: info.attachedAt,
          sha256: info.sha256,
          perceptualHash: info.perceptualHash ?? null,
          manipulationResult: null,
          isSimulated: false,
        });
      }
    }
    return Array.from(byId.values());
  }, [
    telegramConnected,
    telegramToken,
    liveMediaItems,
    attachedMediaHashes,
    incident.id,
  ]);

  const perceptualHashes = useMemo(() => {
    const out: Record<string, { hash: string | null; error: string | null }> =
      {};
    for (const [id, entry] of Object.entries(attachedMediaHashes)) {
      out[id] = {
        hash: entry.perceptualHash ?? null,
        error: entry.perceptualHashError ?? null,
      };
    }
    return out;
  }, [attachedMediaHashes]);

  const imageReuseMatches = useMemo(
    () =>
      buildImageReuseMap(attachedMediaHashes, {
        cases,
        messages: combinedMessages,
        detectionResults,
        releasedMessageIds,
      }),
    [
      attachedMediaHashes,
      cases,
      combinedMessages,
      detectionResults,
      releasedMessageIds,
    ]
  );

  const manipulationChecks = useMemo(() => {
    const out: Record<string, StoredManipulationCheck | null> = {};
    for (const [id, entry] of Object.entries(attachedMediaHashes)) {
      out[id] = entry.manipulationCheck ?? null;
    }
    return out;
  }, [attachedMediaHashes]);

  const accountLinks = useMemo(() => {
    const savedSet = new Set(incident.messageIds);
    const savedMessages = combinedMessages.filter((m) => savedSet.has(m.id));
    return computeAccountLinks(
      savedMessages,
      caseMediaItems,
      reconciledDetectionResults,
      releasedMessageIds,
      { realImageHashes }
    );
  }, [
    incident.messageIds,
    combinedMessages,
    caseMediaItems,
    reconciledDetectionResults,
    releasedMessageIds,
    realImageHashes,
  ]);

  // Inbox possible-connections leads: computed on device across visible messages,
  // preserving Live/Simulated isolation and hiding dismissed leads in memory only.
  const inboxLeads = useMemo(() => {
    const allLeads = computeAccountLinks(
      combinedMessages,
      caseMediaItems,
      reconciledDetectionResults,
      releasedMessageIds,
      { realImageHashes }
    );
    return allLeads.filter((lead) => !dismissedLeadIds.has(lead.id));
  }, [
    combinedMessages,
    caseMediaItems,
    reconciledDetectionResults,
    releasedMessageIds,
    dismissedLeadIds,
    realImageHashes,
  ]);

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

      const nextCases =
        plan.nextCases ??
        casesRef.current.map((c) =>
          c.id === plan.nextIncident.id ? plan.nextIncident : c
        );
      const nextActiveCaseId = plan.nextActiveCaseId ?? activeCaseIdRef.current;
      const prunedSnapshots = pruneUnreferencedSnapshots(
        plan.nextSavedLiveMessages ?? savedLiveMessagesRef.current,
        plan.nextSavedLiveAccounts ?? savedLiveAccountsRef.current,
        nextCases
      );

      if (!activeKey || !activePair) {
        // No vault exists yet: update in-memory state only
        casesRef.current = nextCases;
        activeCaseIdRef.current = nextActiveCaseId;
        savedLiveMessagesRef.current = prunedSnapshots.savedLiveMessages;
        savedLiveAccountsRef.current = prunedSnapshots.savedLiveAccounts;
        incidentRef.current = plan.nextIncident;
        attachedRef.current = plan.nextAttached;
        setCases(nextCases);
        setActiveCaseId(nextActiveCaseId);
        setSavedLiveMessages(prunedSnapshots.savedLiveMessages);
        setSavedLiveAccounts(prunedSnapshots.savedLiveAccounts);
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
          const payloadWithCase =
            'incidentId' in plan.appendDraft.payload
              ? plan.appendDraft.payload
              : {
                  ...plan.appendDraft.payload,
                  incidentId: plan.nextIncident.id,
                };
          const entry = await appendChainEntry(currentChain, {
            id: permanentId,
            entryType: plan.appendDraft.entryType,
            targetId: plan.appendDraft.targetId,
            claimedAt: plan.appendDraft.claimedAt,
            importedAt: new Date().toISOString(),
            payload: payloadWithCase,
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
          buildPersistedCaseState(
            nextCases,
            nextActiveCaseId,
            plan.nextAttached,
            prunedSnapshots.savedLiveMessages,
            prunedSnapshots.savedLiveAccounts
          ),
          newEntries,
          nextChain.length,
          latestHash,
          plan.encryptedMediaBlob
        );

        sealedEntriesRef.current = nextChain;
        casesRef.current = nextCases;
        activeCaseIdRef.current = nextActiveCaseId;
        savedLiveMessagesRef.current = prunedSnapshots.savedLiveMessages;
        savedLiveAccountsRef.current = prunedSnapshots.savedLiveAccounts;
        incidentRef.current = plan.nextIncident;
        attachedRef.current = plan.nextAttached;

        setSealedEntries(nextChain);
        setCases(nextCases);
        setActiveCaseId(nextActiveCaseId);
        setSavedLiveMessages(prunedSnapshots.savedLiveMessages);
        setSavedLiveAccounts(prunedSnapshots.savedLiveAccounts);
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
      await saveEncryptedCaseState(
        key,
        buildPersistedCaseState(
          casesRef.current,
          activeCaseIdRef.current,
          attachedRef.current,
          savedLiveMessagesRef.current,
          savedLiveAccountsRef.current
        )
      );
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
        const normalized = normalizePersistedCaseState(
          savedCase,
          DEMO_INCIDENTS[0]!
        );
        const hydratedCases = normalized.cases.map((c) => {
          const snap = getCaseLiveSnapshots(
            normalized.savedLiveMessages,
            normalized.savedLiveAccounts,
            c
          );
          const msgs = [...inboxMessagesRef.current, ...snap.messages];
          return {
            ...c,
            mediaIds: Array.from(
              new Set([...c.mediaIds, ...deriveMediaIds(c.messageIds, msgs)])
            ),
            accountIds: deriveAccountIds(c.messageIds, msgs),
          };
        });
        const nextActive =
          hydratedCases.find((c) => c.id === normalized.activeCaseId) ??
          hydratedCases[0]!;
        casesRef.current = hydratedCases;
        activeCaseIdRef.current = nextActive.id;
        savedLiveMessagesRef.current = normalized.savedLiveMessages;
        savedLiveAccountsRef.current = normalized.savedLiveAccounts;
        incidentRef.current = nextActive;
        attachedRef.current = normalized.attachedMediaHashes;
        setCases(hydratedCases);
        setActiveCaseId(nextActive.id);
        setSavedLiveMessages(normalized.savedLiveMessages);
        setSavedLiveAccounts(normalized.savedLiveAccounts);
        setAttachedMediaHashes(normalized.attachedMediaHashes);
        setAvailableEncryptedMediaIds(
          await listEncryptedMediaBlobIdsForCase(nextActive.id)
        );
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
      savedLiveMessagesRef.current = {};
      savedLiveAccountsRef.current = {};
      vaultIntegrityFailedRef.current = false;
      setVaultKey(null);
      setSigningKeyPair(null);
      setSealedEntries([]);
      setSavedLiveMessages({});
      setSavedLiveAccounts({});
      setAvailableEncryptedMediaIds(new Set());
      clearStoredMediaPreviews();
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
      savedLiveMessagesRef.current = {};
      savedLiveAccountsRef.current = {};
      vaultIntegrityFailedRef.current = false;
      setVaultInit(false);
      setVaultKey(null);
      setSigningKeyPair(null);
      setSealedEntries([]);
      setSavedLiveMessages({});
      setSavedLiveAccounts({});
      setAvailableEncryptedMediaIds(new Set());
      clearStoredMediaPreviews();
      setVerification(null);
      setVaultIntegrityFailed(false);
      setReceiptRow(null);
      setReceiptError(null);
      setAttachedMediaHashes({});
      setAvailableEncryptedMediaIds(new Set());
      setImportedChatMessages([]);
      setImportedChatAccounts([]);
      setChatImportError(null);
      setChatImportStatus(null);
      setChatImportWarnings([]);
      clearStoredMediaPreviews();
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
        const activeIncidentId = incidentRef.current.id;
        const existingTargets = new Set(
          currentChain
            .filter((e) => e.entryType === 'add_message')
            .map((e) => {
              const entryIncidentId =
                typeof e.payload.incidentId === 'string'
                  ? e.payload.incidentId
                  : DEMO_INCIDENTS[0]!.id;
              return `${entryIncidentId}::${e.targetId}`;
            })
        );

        for (const msgId of incidentRef.current.messageIds) {
          if (existingTargets.has(`${activeIncidentId}::${msgId}`)) {
            continue;
          }
          const msg = combinedMessagesRef.current.find((m) => m.id === msgId);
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
              incidentId: activeIncidentId,
              accountId: msg.accountId,
              text: msg.text,
              language: msg.language,
              provenanceLevel: resolveMessageProvenance(msg),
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
          buildPersistedCaseState(
            casesRef.current,
            activeCaseIdRef.current,
            attachedRef.current,
            savedLiveMessagesRef.current,
            savedLiveAccountsRef.current
          ),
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
    const activeKey = vaultKeyRef.current;
    setVaultBusy(true);
    setVaultError(null);
    try {
      const buffer = await file.arrayBuffer();
      const rawBytes = new Uint8Array(buffer);
      const sha256 = await hashBytes(buffer);
      const targetIncidentId = incidentRef.current.id;

      // Reject duplicate exact-byte uploads already attached to the same case.
      const existingDup = Object.entries(attachedRef.current).find(
        ([, info]) =>
          (!info.incidentId || info.incidentId === targetIncidentId) &&
          info.sha256 === sha256
      );
      if (existingDup) {
        setVaultStatus(
          `This exact image is already attached to the active case as ${existingDup[0]}.`
        );
        return;
      }

      const detectedMime = detectImageMimeFromBytes(rawBytes);
      const dHashResult = await tryComputeBlobDHash(file);
      const manipulationCheck = await tryAnalyseImageManipulation(file);
      const attachedAt = new Date().toISOString();

      // Collision-safe real-media ID generation.
      let seq = Object.keys(attachedRef.current).length + 1;
      let id = `real-media-${seq}`;
      while (id in attachedRef.current) {
        seq += 1;
        id = `real-media-${seq}`;
      }

      const encryptedMediaBlob =
        detectedMime && rawBytes.byteLength <= MAX_IMAGE_BYTES
          ? await encryptMediaBlobRow(activeKey, {
              id,
              incidentId: targetIncidentId,
              fileName: file.name,
              mimeType: detectedMime,
              sizeBytes: file.size,
              sha256,
              importedAt: attachedAt,
              provenanceLevel: 'USER_SUBMITTED',
              bytes: rawBytes,
            })
          : undefined;

      let duplicateDetected = false;
      const saved = await enqueueCaseMutation((latestIncident, latestAttached) => {
        const dupInsideQueue = Object.entries(latestAttached).find(
          ([, info]) =>
            (!info.incidentId || info.incidentId === latestIncident.id) &&
            info.sha256 === sha256
        );
        if (dupInsideQueue) {
          duplicateDetected = true;
          return null;
        }
        let nextId = id;
        let nextSeq = seq;
        while (nextId in latestAttached) {
          nextSeq += 1;
          nextId = `real-media-${nextSeq}`;
        }
        const blobForCase = encryptedMediaBlob
          ? {
              ...encryptedMediaBlob,
              id: nextId,
              incidentId: latestIncident.id,
            }
          : undefined;

        const nextAttached: AttachedMediaMap = {
          ...latestAttached,
          [nextId]: {
            fileName: file.name,
            sizeBytes: file.size,
            sha256,
            attachedAt,
            incidentId: latestIncident.id,
            provenanceLevel: 'USER_SUBMITTED',
            hasEncryptedBlob: Boolean(blobForCase),
            perceptualHash: dHashResult.perceptualHash,
            perceptualHashError: dHashResult.perceptualHashError,
            manipulationCheck,
          },
        };
        const nextMediaIds = latestIncident.mediaIds.includes(nextId)
          ? latestIncident.mediaIds
          : [...latestIncident.mediaIds, nextId];
        const updatedIncident: Incident = {
          ...latestIncident,
          mediaIds: nextMediaIds,
          updatedAt: attachedAt,
        };
        id = nextId;
        return {
          nextIncident: updatedIncident,
          nextCases: casesRef.current.map((c) =>
            c.id === updatedIncident.id ? updatedIncident : c
          ),
          nextActiveCaseId: updatedIncident.id,
          nextAttached,
          encryptedMediaBlob: blobForCase,
          appendDraft: {
            entryType: 'attach_media',
            targetId: nextId,
            claimedAt: null,
            payload: {
              incidentId: updatedIncident.id,
              fileName: file.name,
              sizeBytes: file.size,
              provenanceLevel: 'USER_SUBMITTED',
            },
            mediaHashes: { [file.name]: sha256 },
          },
          successLabel: dHashResult.perceptualHash
            ? `Hashed real file bytes and perceptual fingerprint for ${file.name} and appended to chain.`
            : `Hashed real file bytes for ${file.name} and appended to chain.`,
        };
      });
      if (saved) {
        if (encryptedMediaBlob) {
          setAvailableEncryptedMediaIds((prev) => {
            const next = new Set(prev);
            next.add(id);
            return next;
          });
        }
        setVaultStatus(
          dHashResult.perceptualHash
            ? `Hashed real file bytes and perceptual fingerprint for ${file.name} and appended to chain.`
            : `Hashed real file bytes for ${file.name} and appended to chain. ${dHashResult.perceptualHashError ?? ''}`.trim()
        );
      } else if (duplicateDetected) {
        setVaultStatus(
          `This exact image is already attached to the active case.`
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

  function clearTelegramSession() {
    setTelegramConnected(false);
    setTelegramBusy(false);
    setTelegramToken('');
    telegramTokenRef.current = '';
    setTelegramJoinLink(null);
    setTelegramBotUsername(null);
    setTelegramError(null);
    setLiveMessages([]);
    setLiveAccounts([]);
    setLiveMediaItems([]);
    setLiveMediaMeta({});
    setLiveMediaPreviews({});
    setImportingMediaId(null);
    setLiveMediaImportErrors({});
    clearStoredMediaPreviews();
    setDismissedLeadIds(new Set());
    telegramAfterUpdateIdRef.current = 0;
  }

  async function handleLoadLiveImagePreview(mediaId: string) {
    const token = telegramTokenRef.current.trim();
    if (!token) {
      setLiveMediaPreviews((prev) => ({
        ...prev,
        [mediaId]: {
          status: 'error',
          error: 'Connect to the local Telegram relay before loading this image.',
        },
      }));
      return;
    }

    setLiveMediaPreviews((prev) => ({
      ...prev,
      [mediaId]: { status: 'loading' },
    }));

    const fetched = await fetchTelegramImageBytes(token, mediaId);
    if (!fetched.ok) {
      setLiveMediaPreviews((prev) => ({
        ...prev,
        [mediaId]: { status: 'error', error: fetched.error },
      }));
      return;
    }

    try {
      const reencoded = await reencodeImageForPreview(
        fetched.bytes,
        fetched.mimeType
      );
      setLiveMediaPreviews((prev) => ({
        ...prev,
        [mediaId]: {
          status: 'ready',
          dataUrl: reencoded.dataUrl,
          width: reencoded.width,
          height: reencoded.height,
          mimeType: reencoded.mimeType,
        },
      }));
    } catch (err) {
      setLiveMediaPreviews((prev) => ({
        ...prev,
        [mediaId]: {
          status: 'error',
          error:
            err instanceof ImageSafetyError
              ? err.message
              : 'File signature matched JPEG/PNG/WebP, but this browser could not decode a re-encoded preview.',
        },
      }));
    }
  }

  function handleCoverStoredMedia(mediaId: string) {
    setStoredMediaPreviews((prev) => {
      const existing = prev[mediaId];
      if (existing?.dataUrl?.startsWith('blob:')) {
        URL.revokeObjectURL(existing.dataUrl);
      }
      const next = { ...prev };
      delete next[mediaId];
      return next;
    });
  }

  async function handleOpenStoredMedia(
    mediaId: string,
    expectedSha256: string | null
  ) {
    const key = vaultKeyRef.current;
    if (!key) {
      setStoredMediaPreviews((prev) => ({
        ...prev,
        [mediaId]: {
          status: 'error',
          integrityFailed: false,
          error: 'Unlock the evidence vault to view stored images.',
        },
      }));
      return;
    }

    setStoredMediaPreviews((prev) => ({
      ...prev,
      [mediaId]: { status: 'loading' },
    }));

    const result = await loadAndVerifyEncryptedMediaBlob(
      key,
      mediaId,
      incidentRef.current.id,
      expectedSha256
    );
    if (!result.ok) {
      setStoredMediaPreviews((prev) => ({
        ...prev,
        [mediaId]: {
          status: 'error',
          integrityFailed:
            result.reason === 'decrypt_failed' ||
            result.reason === 'integrity_failed',
          error: result.error,
        },
      }));
      return;
    }

    try {
      const reencoded = await reencodeImageForPreview(
        result.bytes,
        result.mimeType
      );
      if (!vaultKeyRef.current || incidentRef.current.id === '') {
        return;
      }
      setStoredMediaPreviews((prev) => ({
        ...prev,
        [mediaId]: {
          status: 'ready',
          dataUrl: reencoded.dataUrl,
          width: reencoded.width,
          height: reencoded.height,
          mimeType: reencoded.mimeType,
        },
      }));
    } catch (err) {
      setStoredMediaPreviews((prev) => ({
        ...prev,
        [mediaId]: {
          status: 'error',
          integrityFailed: false,
          error:
            err instanceof ImageSafetyError
              ? err.message
              : 'SHA-256 fingerprint verified, but this browser could not decode a re-encoded preview.',
        },
      }));
    }
  }

  async function handleImportLiveImageToCase(mediaId: string) {
    // Synchronous guard prevents duplicate rapid imports before React re-renders.
    if (importingMediaIdsRef.current.has(mediaId)) {
      return;
    }
    const meta = liveMediaMeta[mediaId];
    if (!meta || meta.status !== 'available') {
      setLiveMediaImportErrors((prev) => ({
        ...prev,
        [mediaId]: 'Only supported images within the 5 MiB limit can be imported.',
      }));
      return;
    }
    if (!ensureCanModifyCase() || !vaultKeyRef.current) {
      setLiveMediaImportErrors((prev) => ({
        ...prev,
        [mediaId]:
          'Unlock your encrypted evidence vault on the Evidence screen before importing an image.',
      }));
      return;
    }
    const activeKey = vaultKeyRef.current;
    const token = telegramTokenRef.current.trim();
    if (!token) {
      setLiveMediaImportErrors((prev) => ({
        ...prev,
        [mediaId]: 'Connect to the local Telegram relay before importing an image.',
      }));
      return;
    }

    importingMediaIdsRef.current.add(mediaId);
    setImportingMediaId(mediaId);
    setLiveMediaImportErrors((prev) => {
      const next = { ...prev };
      delete next[mediaId];
      return next;
    });
    try {
      const fetched = await fetchTelegramImageBytes(token, mediaId);
      if (!fetched.ok) {
        setLiveMediaImportErrors((prev) => ({
          ...prev,
          [mediaId]: fetched.error,
        }));
        return;
      }
      const buffer = new ArrayBuffer(fetched.bytes.byteLength);
      new Uint8Array(buffer).set(fetched.bytes);
      const sha256 = await hashBytes(buffer);
      const imageBlob = new Blob([buffer], { type: fetched.mimeType });
      const dHashResult = await tryComputeBlobDHash(imageBlob);
      const manipulationCheck = await tryAnalyseImageManipulation(imageBlob);
      const nowIso = new Date().toISOString();
      const targetIncidentId = incidentRef.current.id;

      // Never overwrite an encrypted blob belonging to a different case.
      const existingBlob = await getRawEncryptedMediaBlob(mediaId);
      if (existingBlob && existingBlob.incidentId !== targetIncidentId) {
        setLiveMediaImportErrors((prev) => ({
          ...prev,
          [mediaId]:
            'This image is already saved in another case and will not be overwritten.',
        }));
        return;
      }

      const preExistingEntry = attachedRef.current[mediaId];
      if (
        preExistingEntry?.incidentId &&
        preExistingEntry.incidentId !== targetIncidentId
      ) {
        setLiveMediaImportErrors((prev) => ({
          ...prev,
          [mediaId]:
            'This image record belongs to another case and cannot be upgraded here.',
        }));
        return;
      }

      const isUpgradePath = Boolean(
        preExistingEntry &&
          (!preExistingEntry.incidentId ||
            preExistingEntry.incidentId === targetIncidentId) &&
          !existingBlob
      );

      if (isUpgradePath && preExistingEntry) {
        // Strictly match the already sealed SHA-256 fingerprint before upgrading.
        if (sha256 !== preExistingEntry.sha256) {
          setLiveMediaImportErrors((prev) => ({
            ...prev,
            [mediaId]:
              'Downloaded image does not match the saved SHA-256 fingerprint. Original record preserved.',
          }));
          return;
        }
      }

      // Encrypt verified image bytes before opening the atomic IndexedDB transaction.
      const encryptedMediaBlob = await encryptMediaBlobRow(activeKey, {
        id: mediaId,
        incidentId: isUpgradePath && preExistingEntry?.incidentId
          ? preExistingEntry.incidentId
          : targetIncidentId,
        fileName: isUpgradePath && preExistingEntry
          ? preExistingEntry.fileName
          : meta.fileName,
        mimeType: fetched.mimeType,
        sizeBytes: isUpgradePath && preExistingEntry
          ? preExistingEntry.sizeBytes
          : fetched.sizeBytes,
        sha256,
        importedAt: isUpgradePath && preExistingEntry
          ? preExistingEntry.attachedAt
          : nowIso,
        provenanceLevel: isUpgradePath && preExistingEntry?.provenanceLevel
          ? preExistingEntry.provenanceLevel
          : 'IMPORTED_EXPORT',
        bytes: fetched.bytes,
      });

      let rejectionReason: string | null = null;
      let upgradedExisting = false;
      const saved = await enqueueCaseMutation((latestIncident, latestAttached) => {
        const latestExisting = latestAttached[mediaId];
        // Never touch an entry scoped to a different case.
        if (
          latestExisting?.incidentId &&
          latestExisting.incidentId !== latestIncident.id
        ) {
          rejectionReason =
            'This image record belongs to another case and cannot be modified here.';
          return null;
        }
        // Idempotency guard: skip only if encrypted blob is already recorded for this case.
        if (
          latestExisting?.incidentId === latestIncident.id &&
          latestExisting?.hasEncryptedBlob
        ) {
          rejectionReason = 'Image is already encrypted and saved in this case.';
          return null;
        }

        if (latestExisting) {
          // Legacy fingerprint-only upgrade: verify exact hash match, keep original
          // metadata/provenance/chain untouched, and DO NOT append another attach_media entry.
          if (sha256 !== latestExisting.sha256) {
            rejectionReason =
              'Downloaded image does not match the saved SHA-256 fingerprint. Original record preserved.';
            return null;
          }
          upgradedExisting = true;
          const nextAttached: AttachedMediaMap = {
            ...latestAttached,
            [mediaId]: {
              ...latestExisting,
              hasEncryptedBlob: true,
              perceptualHash:
                latestExisting.perceptualHash ?? dHashResult.perceptualHash,
              perceptualHashError:
                latestExisting.perceptualHash
                  ? null
                  : dHashResult.perceptualHashError,
              manipulationCheck:
                latestExisting.manipulationCheck ?? manipulationCheck,
            },
          };
          const blobForCase =
            encryptedMediaBlob.incidentId ===
            (latestExisting.incidentId ?? latestIncident.id)
              ? encryptedMediaBlob
              : {
                  ...encryptedMediaBlob,
                  incidentId: latestExisting.incidentId ?? latestIncident.id,
                };
          return {
            nextIncident: latestIncident,
            nextAttached,
            encryptedMediaBlob: blobForCase,
            successLabel: 'Image encrypted and saved to active case.',
          };
        }

        const blobForCase =
          encryptedMediaBlob.incidentId === latestIncident.id
            ? encryptedMediaBlob
            : { ...encryptedMediaBlob, incidentId: latestIncident.id };
        const nextAttached: AttachedMediaMap = {
          ...latestAttached,
          [mediaId]: {
            fileName: meta.fileName,
            sizeBytes: fetched.sizeBytes,
            sha256,
            attachedAt: nowIso,
            incidentId: latestIncident.id,
            provenanceLevel: 'IMPORTED_EXPORT',
            hasEncryptedBlob: true,
            perceptualHash: dHashResult.perceptualHash,
            perceptualHashError: dHashResult.perceptualHashError,
            manipulationCheck,
          },
        };
        const nextMediaIds = latestIncident.mediaIds.includes(mediaId)
          ? latestIncident.mediaIds
          : [...latestIncident.mediaIds, mediaId];
        const updatedIncident: Incident = {
          ...latestIncident,
          mediaIds: nextMediaIds,
          updatedAt: nowIso,
        };
        return {
          nextIncident: updatedIncident,
          nextCases: casesRef.current.map((c) =>
            c.id === updatedIncident.id ? updatedIncident : c
          ),
          nextActiveCaseId: updatedIncident.id,
          nextAttached,
          encryptedMediaBlob: blobForCase,
          appendDraft: {
            entryType: 'attach_media',
            targetId: mediaId,
            claimedAt: null,
            payload: {
              incidentId: updatedIncident.id,
              fileName: meta.fileName,
              sizeBytes: fetched.sizeBytes,
              mimeType: fetched.mimeType,
              provenanceLevel: 'IMPORTED_EXPORT',
            },
            mediaHashes: { [meta.fileName]: sha256 },
          },
          successLabel: 'Image encrypted and saved to active case.',
        };
      });
      if (saved) {
        setAvailableEncryptedMediaIds((prev) => {
          const next = new Set(prev);
          next.add(mediaId);
          return next;
        });
        setVaultStatus(
          upgradedExisting
            ? 'Encrypted copy saved and verified against the existing fingerprint.'
            : 'Image encrypted and saved to active case.'
        );
      } else {
        setLiveMediaImportErrors((prev) => ({
          ...prev,
          [mediaId]:
            rejectionReason ??
            'Could not save the encrypted image and chain record together. Nothing was saved.',
        }));
      }
    } catch {
      setLiveMediaImportErrors((prev) => ({
        ...prev,
        [mediaId]:
          'Could not encrypt and import this image into the active case. Nothing was saved.',
      }));
    } finally {
      importingMediaIdsRef.current.delete(mediaId);
      setImportingMediaId(null);
    }
  }

  async function pollTelegramOnce(tokenOverride?: string) {
    const activeToken = (tokenOverride ?? telegramTokenRef.current).trim();
    if (!activeToken) {
      return;
    }
    setTelegramBusy(true);
    const result = await pollTelegramMessages(
      activeToken,
      telegramAfterUpdateIdRef.current
    );
    if (!result.ok) {
      setTelegramError(result.error);
      if (result.status === 401 || result.status === 403) {
        setTelegramConnected(false);
        setLiveMessages([]);
        setLiveAccounts([]);
        setLiveMediaItems([]);
        setLiveMediaMeta({});
        setLiveMediaPreviews({});
        setLiveMediaImportErrors({});
        setTelegramJoinLink(null);
      }
      setTelegramBusy(false);
      return;
    }

    setTelegramError(null);
    setTelegramConnected(true);
    if (result.joinLink) {
      setTelegramJoinLink(result.joinLink);
    }
    if (result.botUsername) {
      setTelegramBotUsername(result.botUsername);
    }
    if (result.latestUpdateId > telegramAfterUpdateIdRef.current) {
      telegramAfterUpdateIdRef.current = result.latestUpdateId;
    }

    if (result.messages.length > 0) {
      const importedAt = new Date().toISOString();
      const mapped = result.messages.map((item) =>
        mapTelegramMessageToDomain(item, importedAt)
      );
      setLiveAccounts((prev) => {
        const seen = new Set(prev.map((a) => a.id));
        const next = [...prev];
        for (const { account } of mapped) {
          if (!seen.has(account.id)) {
            seen.add(account.id);
            next.push(account);
          }
        }
        return next;
      });
      setLiveMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const next = [...prev];
        for (const { message } of mapped) {
          if (!seen.has(message.id)) {
            seen.add(message.id);
            next.push(message);
          }
        }
        return next;
      });
      const newMediaItems = mapped
        .map((m) => m.mediaItem)
        .filter((item): item is MediaItem => item !== null);
      if (newMediaItems.length > 0) {
        setLiveMediaItems((prev) => {
          const seen = new Set(prev.map((i) => i.id));
          const next = [...prev];
          for (const item of newMediaItems) {
            if (!seen.has(item.id)) {
              seen.add(item.id);
              next.push(item);
            }
          }
          return next;
        });
        setLiveMediaMeta((prev) => {
          const next = { ...prev };
          for (const raw of result.messages) {
            if (raw.attachment) {
              next[raw.attachment.mediaId] = raw.attachment;
            }
          }
          return next;
        });
      }
    }
    setTelegramBusy(false);
  }

  async function handleConnectTelegram() {
    const token = telegramTokenRef.current.trim();
    if (!token) {
      setTelegramError(
        'Paste the local relay token printed when telegram_relay.py started.'
      );
      return;
    }
    setTelegramBusy(true);
    setTelegramError(null);
    telegramAfterUpdateIdRef.current = 0;
    const statusRes = await fetchTelegramRelayStatus(token);
    if (!statusRes.ok) {
      setTelegramError(statusRes.error);
      setTelegramConnected(false);
      setTelegramBusy(false);
      return;
    }
    setTelegramJoinLink(statusRes.status.joinLink);
    setTelegramBotUsername(statusRes.status.botUsername);
    setTelegramConnected(true);
    await pollTelegramOnce(token);
  }

  useEffect(() => {
    if (!telegramConnected || !telegramToken.trim()) {
      return;
    }
    const interval = window.setInterval(() => {
      void pollTelegramOnce();
    }, 5000);
    return () => window.clearInterval(interval);
  }, [telegramConnected, telegramToken]);

  function handleAutoLock() {
    const hadSensitiveState =
      Boolean(vaultKeyRef.current) ||
      releasedMessageIdsRef.current.size > 0 ||
      complaintOptionsRef.current.includeUnmaskedPrivateDetails ||
      complaintOptionsRef.current.includeHeldMessages ||
      hasRevealedDetailRef.current ||
      localAiTokenRef.current.length > 0 ||
      telegramTokenRef.current.length > 0;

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
    clearTelegramSession();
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
    clearTelegramSession();
    setImportedChatMessages([]);
    setImportedChatAccounts([]);
    setChatImportError(null);
    setChatImportStatus(null);
    setChatImportWarnings([]);
    resetComplaintPrivacyAndScrubDrafts();
    setQuickHidden(true);
  }

  async function handleImportChatFile(file: File, selfSenderName?: string) {
    setChatImportBusy(true);
    setChatImportError(null);
    setChatImportStatus(null);
    setChatImportWarnings([]);
    try {
      const parsed = await importChatExportFile(file, { selfSenderName });
      const existingIds = new Set(combinedMessagesRef.current.map((m) => m.id));
      const newMessages = parsed.messages.filter((m) => !existingIds.has(m.id));
      const skippedDupCount = parsed.messages.length - newMessages.length;

      if (newMessages.length > 0) {
        setImportedChatMessages((prev) => {
          const seen = new Set(prev.map((m) => m.id));
          return [...prev, ...newMessages.filter((m) => !seen.has(m.id))];
        });
        setImportedChatAccounts((prev) => {
          const seen = new Set(prev.map((a) => a.id));
          return [...prev, ...parsed.accounts.filter((a) => !seen.has(a.id))];
        });
        setInboxViewState((prev) => ({
          ...prev,
          searchQuery: '',
          languageFilter: 'all',
          selectedThreadId: newMessages[0]!.threadId,
          mobileView: 'reader',
        }));
      }

      setChatImportWarnings(parsed.warnings);
      setChatImportStatus(
        newMessages.length > 0
          ? `Imported ${newMessages.length} ${
              newMessages.length === 1 ? 'message' : 'messages'
            } from ${parsed.sourceFileName} (rule-based check running on device).${
              skippedDupCount > 0
                ? ` Skipped ${skippedDupCount} duplicate${
                    skippedDupCount === 1 ? '' : 's'
                  }.`
                : ''
            }`
          : skippedDupCount > 0
            ? `All ${skippedDupCount} messages from ${parsed.sourceFileName} are already loaded (zero duplicates added).`
            : `No messages imported from ${parsed.sourceFileName}.`
      );
    } catch (err) {
      setChatImportError(
        err instanceof Error
          ? err.message
          : 'Could not read the selected chat export file.'
      );
    } finally {
      setChatImportBusy(false);
    }
  }

  function handleSaveImportedChatToCase() {
    if (!ensureCanModifyCase() || importedChatMessages.length === 0) {
      return;
    }
    const batch = [...importedChatMessages];
    for (const msg of batch) {
      const acc = allAccountsRef.current.find((a) => a.id === msg.accountId);
      void enqueueCaseMutation((latestIncident, latestAttached) => {
        if (latestIncident.messageIds.includes(msg.id)) {
          return null;
        }
        const nextMessageIds = [...latestIncident.messageIds, msg.id];
        const nextIncident: Incident = {
          ...latestIncident,
          messageIds: nextMessageIds,
          mediaIds: Array.from(
            new Set([
              ...latestIncident.mediaIds,
              ...deriveMediaIds(nextMessageIds, combinedMessagesRef.current),
            ])
          ),
          accountIds: deriveAccountIds(
            nextMessageIds,
            combinedMessagesRef.current
          ),
          updatedAt: new Date().toISOString(),
        };
        const nextSavedMsgs = { ...savedLiveMessagesRef.current };
        const nextSavedAccs = { ...savedLiveAccountsRef.current };
        if (isPersistableNonSimulatedMessage(msg)) {
          const existingSnap = nextSavedMsgs[msg.id];
          nextSavedMsgs[msg.id] = toPersistedLiveMessageSnapshot(
            msg,
            latestIncident.id,
            existingSnap?.caseIds ?? []
          );
          if (acc && isPersistableNonSimulatedAccount(acc)) {
            nextSavedAccs[acc.id] = toPersistedLiveAccountSnapshot(acc);
          }
        }
        return {
          nextIncident,
          nextAttached: latestAttached,
          nextSavedLiveMessages: nextSavedMsgs,
          nextSavedLiveAccounts: nextSavedAccs,
          appendDraft: {
            entryType: 'add_message',
            targetId: msg.id,
            claimedAt: msg.claimedAt,
            payload: {
              incidentId: latestIncident.id,
              accountId: msg.accountId,
              text: msg.text,
              language: msg.language,
              provenanceLevel: resolveMessageProvenance(msg),
            },
          },
          successLabel: `Saved ${batch.length} imported ${
            batch.length === 1 ? 'message' : 'messages'
          } to "${latestIncident.title}".`,
        };
      });
    }
    setChatImportStatus(
      `Saved ${batch.length} imported ${
        batch.length === 1 ? 'message' : 'messages'
      } to the active case.`
    );
  }

  function handleClearImportedChat() {
    setImportedChatMessages([]);
    setImportedChatAccounts([]);
    setChatImportWarnings([]);
    setChatImportError(null);
    setChatImportStatus('Cleared unsaved imported chat messages from Inbox.');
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
    const msg = combinedMessagesRef.current.find((m) => m.id === messageId);
    const acc = msg
      ? allAccountsRef.current.find((a) => a.id === msg.accountId)
      : undefined;
    void enqueueCaseMutation((latestIncident, latestAttached) => {
      const exists = latestIncident.messageIds.includes(messageId);
      const nextMessageIds = exists
        ? latestIncident.messageIds.filter((id) => id !== messageId)
        : [...latestIncident.messageIds, messageId];

      const nextIncident: Incident = {
        ...latestIncident,
        messageIds: nextMessageIds,
        mediaIds: deriveMediaIds(nextMessageIds, combinedMessagesRef.current),
        accountIds: deriveAccountIds(nextMessageIds, combinedMessagesRef.current),
        updatedAt: new Date().toISOString(),
      };

      let nextSavedMsgs = { ...savedLiveMessagesRef.current };
      let nextSavedAccs = { ...savedLiveAccountsRef.current };
      if (!exists && msg && isPersistableNonSimulatedMessage(msg)) {
        const existingSnap = nextSavedMsgs[msg.id];
        nextSavedMsgs[msg.id] = toPersistedLiveMessageSnapshot(
          msg,
          latestIncident.id,
          existingSnap?.caseIds ?? []
        );
        if (acc && isPersistableNonSimulatedAccount(acc)) {
          nextSavedAccs[acc.id] = toPersistedLiveAccountSnapshot(acc);
        }
      } else if (exists && nextSavedMsgs[messageId]) {
        const snap = nextSavedMsgs[messageId]!;
        nextSavedMsgs[messageId] = {
          ...snap,
          caseIds: snap.caseIds.filter((cid) => cid !== latestIncident.id),
        };
      }

      const provenanceLevel = msg ? resolveMessageProvenance(msg) : undefined;

      return {
        nextIncident,
        nextAttached: latestAttached,
        nextSavedLiveMessages: nextSavedMsgs,
        nextSavedLiveAccounts: nextSavedAccs,
        appendDraft: {
          entryType: exists ? 'remove_message' : 'add_message',
          targetId: messageId,
          claimedAt: msg?.claimedAt ?? null,
          payload: exists
            ? {
                incidentId: latestIncident.id,
                reason:
                  'Removed from active case view (append-only entry preserved).',
                ...(provenanceLevel ? { provenanceLevel } : {}),
              }
            : {
                incidentId: latestIncident.id,
                accountId: msg?.accountId ?? '',
                text: msg?.text ?? '',
                language: msg?.language ?? 'en',
                ...(provenanceLevel ? { provenanceLevel } : {}),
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
            const restoredMsgs = { ...savedLiveMessagesRef.current };
            const restoredAccs = { ...savedLiveAccountsRef.current };
            if (exists && msg && isPersistableNonSimulatedMessage(msg)) {
              const currSnap = restoredMsgs[msg.id];
              restoredMsgs[msg.id] = toPersistedLiveMessageSnapshot(
                msg,
                currIncident.id,
                currSnap?.caseIds ?? []
              );
              if (acc && isPersistableNonSimulatedAccount(acc)) {
                restoredAccs[acc.id] = toPersistedLiveAccountSnapshot(acc);
              }
            }
            return {
              nextIncident: {
                ...currIncident,
                messageIds: restoredIds,
                mediaIds: deriveMediaIds(restoredIds, combinedMessagesRef.current),
                accountIds: deriveAccountIds(
                  restoredIds,
                  combinedMessagesRef.current
                ),
                updatedAt: new Date().toISOString(),
              },
              nextAttached: currAttached,
              nextSavedLiveMessages: restoredMsgs,
              nextSavedLiveAccounts: restoredAccs,
              appendDraft: {
                entryType: exists ? 'add_message' : 'remove_message',
                targetId: messageId,
                claimedAt: msg?.claimedAt ?? null,
                payload: {
                  incidentId: currIncident.id,
                  reason: 'Undo action recorded as new append-only entry.',
                  ...(provenanceLevel ? { provenanceLevel } : {}),
                },
              },
              successLabel: 'Undid last case change.',
            };
          });
        },
      };
    });
  }

  function handleDismissLead(leadId: string) {
    // In-memory only: never deletes underlying messages or writes a dismissal record.
    setDismissedLeadIds((prev) => {
      const next = new Set(prev);
      next.add(leadId);
      return next;
    });
  }

  function handleAddLeadToActiveCase(lead: AccountLink) {
    if (!ensureCanModifyCase()) {
      return;
    }
    const leadMessages = lead.messageIds
      .map((id) => combinedMessagesRef.current.find((m) => m.id === id))
      .filter((m): m is Message => Boolean(m));
    if (leadMessages.length === 0) {
      return;
    }

    // Queue one atomic append-only write per newly added message with exact incidentId.
    for (const msg of leadMessages) {
      const acc = allAccountsRef.current.find((a) => a.id === msg.accountId);
      void enqueueCaseMutation((latestIncident, latestAttached) => {
        if (latestIncident.messageIds.includes(msg.id)) {
          return null;
        }
        const nextMessageIds = [...latestIncident.messageIds, msg.id];
        const nextIncident: Incident = {
          ...latestIncident,
          messageIds: nextMessageIds,
          mediaIds: deriveMediaIds(nextMessageIds, combinedMessagesRef.current),
          accountIds: deriveAccountIds(
            nextMessageIds,
            combinedMessagesRef.current
          ),
          updatedAt: new Date().toISOString(),
        };

        const nextSavedMsgs = { ...savedLiveMessagesRef.current };
        const nextSavedAccs = { ...savedLiveAccountsRef.current };
        if (isPersistableNonSimulatedMessage(msg)) {
          const existingSnap = nextSavedMsgs[msg.id];
          nextSavedMsgs[msg.id] = toPersistedLiveMessageSnapshot(
            msg,
            latestIncident.id,
            existingSnap?.caseIds ?? []
          );
          if (acc && isPersistableNonSimulatedAccount(acc)) {
            nextSavedAccs[acc.id] = toPersistedLiveAccountSnapshot(acc);
          }
        }

        return {
          nextIncident,
          nextAttached: latestAttached,
          nextSavedLiveMessages: nextSavedMsgs,
          nextSavedLiveAccounts: nextSavedAccs,
          appendDraft: {
            entryType: 'add_message',
            targetId: msg.id,
            claimedAt: msg.claimedAt,
            payload: {
              incidentId: latestIncident.id,
              accountId: msg.accountId,
              text: msg.text,
              language: msg.language,
              provenanceLevel: resolveMessageProvenance(msg),
            },
          },
          successLabel: `Added lead message(s) to "${latestIncident.title}".`,
        };
      });
    }
  }

  function handleCreateCaseFromLead(lead: AccountLink, title: string) {
    if (!ensureCanModifyCase()) {
      return;
    }
    const cleanTitle = title.trim();
    const leadMessages = lead.messageIds
      .map((id) => combinedMessagesRef.current.find((m) => m.id === id))
      .filter((m): m is Message => Boolean(m));
    if (!cleanTitle || leadMessages.length === 0) {
      return;
    }

    const now = new Date().toISOString();
    const newCaseId = `case-${Date.now()}-${casesRef.current.length + 1}`;
    const hasOnlySimulated = leadMessages.every((m) => m.isSimulated);
    const firstMsg = leadMessages[0]!;

    // First message creates the isolated new case inside the queued atomic tx.
    const firstAcc = allAccountsRef.current.find(
      (a) => a.id === firstMsg.accountId
    );
    void enqueueCaseMutation((_curr, latestAttached) => {
      const initIds = [firstMsg.id];
      const newCase: Incident = {
        id: newCaseId,
        title: cleanTitle,
        summary: `Created by you from a Possible connections lead (${leadMessages.length} ${
          leadMessages.length === 1 ? 'message' : 'messages'
        }). Links are leads only, not proof.`,
        status: 'open',
        accountIds: deriveAccountIds(initIds, combinedMessagesRef.current),
        messageIds: initIds,
        mediaIds: deriveMediaIds(initIds, combinedMessagesRef.current),
        openedAt: now,
        updatedAt: now,
        userNote: '',
        isSimulated: hasOnlySimulated,
      };
      const nextSavedMsgs = { ...savedLiveMessagesRef.current };
      const nextSavedAccs = { ...savedLiveAccountsRef.current };
      if (isPersistableNonSimulatedMessage(firstMsg)) {
        const existingSnap = nextSavedMsgs[firstMsg.id];
        nextSavedMsgs[firstMsg.id] = toPersistedLiveMessageSnapshot(
          firstMsg,
          newCaseId,
          existingSnap?.caseIds ?? []
        );
        if (firstAcc && isPersistableNonSimulatedAccount(firstAcc)) {
          nextSavedAccs[firstAcc.id] = toPersistedLiveAccountSnapshot(firstAcc);
        }
      }
      return {
        nextIncident: newCase,
        nextCases: [...casesRef.current, newCase],
        nextActiveCaseId: newCaseId,
        nextAttached: latestAttached,
        nextSavedLiveMessages: nextSavedMsgs,
        nextSavedLiveAccounts: nextSavedAccs,
        appendDraft: {
          entryType: 'add_message',
          targetId: firstMsg.id,
          claimedAt: firstMsg.claimedAt,
          payload: {
            incidentId: newCaseId,
            accountId: firstMsg.accountId,
            text: firstMsg.text,
            language: firstMsg.language,
            provenanceLevel: resolveMessageProvenance(firstMsg),
          },
        },
        successLabel: `Created new case "${cleanTitle}" with ${leadMessages.length} ${
          leadMessages.length === 1 ? 'message' : 'messages'
        }.`,
      };
    });

    // Remaining messages append to that exact newCaseId (existing cases untouched).
    for (const msg of leadMessages.slice(1)) {
      const acc = allAccountsRef.current.find((a) => a.id === msg.accountId);
      void enqueueCaseMutation((_curr, latestAttached) => {
        const targetCase = casesRef.current.find((c) => c.id === newCaseId);
        if (!targetCase || targetCase.messageIds.includes(msg.id)) {
          return null;
        }
        const nextIds = [...targetCase.messageIds, msg.id];
        const updatedCase: Incident = {
          ...targetCase,
          messageIds: nextIds,
          mediaIds: deriveMediaIds(nextIds, combinedMessagesRef.current),
          accountIds: deriveAccountIds(nextIds, combinedMessagesRef.current),
          updatedAt: new Date().toISOString(),
        };
        const nextSavedMsgs = { ...savedLiveMessagesRef.current };
        const nextSavedAccs = { ...savedLiveAccountsRef.current };
        if (isPersistableNonSimulatedMessage(msg)) {
          const existingSnap = nextSavedMsgs[msg.id];
          nextSavedMsgs[msg.id] = toPersistedLiveMessageSnapshot(
            msg,
            newCaseId,
            existingSnap?.caseIds ?? []
          );
          if (acc && isPersistableNonSimulatedAccount(acc)) {
            nextSavedAccs[acc.id] = toPersistedLiveAccountSnapshot(acc);
          }
        }
        return {
          nextIncident: updatedCase,
          nextCases: casesRef.current.map((c) =>
            c.id === newCaseId ? updatedCase : c
          ),
          nextActiveCaseId: newCaseId,
          nextAttached: latestAttached,
          nextSavedLiveMessages: nextSavedMsgs,
          nextSavedLiveAccounts: nextSavedAccs,
          appendDraft: {
            entryType: 'add_message',
            targetId: msg.id,
            claimedAt: msg.claimedAt,
            payload: {
              incidentId: newCaseId,
              accountId: msg.accountId,
              text: msg.text,
              language: msg.language,
              provenanceLevel: resolveMessageProvenance(msg),
            },
          },
          successLabel: `Created new case "${cleanTitle}" with ${leadMessages.length} ${
            leadMessages.length === 1 ? 'message' : 'messages'
          }.`,
        };
      });
    }
  }

  function handleSelectCase(caseId: string) {
    const target = casesRef.current.find((c) => c.id === caseId);
    if (!target || target.id === activeCaseIdRef.current) {
      return;
    }
    planeRef.current?.cancelFlight();
    activeCaseIdRef.current = target.id;
    incidentRef.current = target;
    setActiveCaseId(target.id);
    clearStoredMediaPreviews();
    setMaskResetEpoch((prev) => prev + 1);
    setUndoState({ label: `Switched to case "${target.title}".` });
    if (vaultKeyRef.current) {
      void listEncryptedMediaBlobIdsForCase(target.id).then((ids) => {
        if (activeCaseIdRef.current === target.id && vaultKeyRef.current) {
          setAvailableEncryptedMediaIds(ids);
        }
      });
    } else {
      setAvailableEncryptedMediaIds(new Set());
    }
    if (vaultKeyRef.current && signingPairRef.current && !vaultIntegrityFailedRef.current) {
      void writeQueueRef.current.enqueue(async () => {
        const key = vaultKeyRef.current;
        if (!key || vaultIntegrityFailedRef.current) {
          return;
        }
        try {
          await saveEncryptedCaseState(
            key,
            buildPersistedCaseState(
              casesRef.current,
              target.id,
              attachedRef.current,
              savedLiveMessagesRef.current,
              savedLiveAccountsRef.current
            )
          );
        } catch {
          setVaultError('Could not save active case selection.');
        }
      });
    }
  }

  function handleCreateEmptyCase(title: string) {
    if (!ensureCanModifyCase()) {
      return;
    }
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      return;
    }
    const now = new Date().toISOString();
    const newCaseId = `case-${Date.now()}-${casesRef.current.length + 1}`;
    void enqueueCaseMutation((_curr, latestAttached) => {
      const newCase: Incident = {
        id: newCaseId,
        title: cleanTitle,
        summary: 'Created by you. Add messages from Inbox or Possible connections.',
        status: 'open',
        accountIds: [],
        messageIds: [],
        mediaIds: [],
        openedAt: now,
        updatedAt: now,
        userNote: '',
        isSimulated: false,
      };
      return {
        nextIncident: newCase,
        nextCases: [...casesRef.current, newCase],
        nextActiveCaseId: newCaseId,
        nextAttached: latestAttached,
        successLabel: `Created new empty case "${cleanTitle}".`,
      };
    });
  }

  function handleRemoveMessageFromCase(messageId: string) {
    const msg = combinedMessagesRef.current.find((m) => m.id === messageId);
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
        mediaIds: deriveMediaIds(nextMessageIds, combinedMessagesRef.current),
        accountIds: deriveAccountIds(nextMessageIds, combinedMessagesRef.current),
        updatedAt: new Date().toISOString(),
      };

      const nextSavedMsgs = { ...savedLiveMessagesRef.current };
      const nextSavedAccs = { ...savedLiveAccountsRef.current };
      if (nextSavedMsgs[messageId]) {
        const snap = nextSavedMsgs[messageId]!;
        nextSavedMsgs[messageId] = {
          ...snap,
          caseIds: snap.caseIds.filter((cid) => cid !== latestIncident.id),
        };
      }
      const provenanceLevel = msg ? resolveMessageProvenance(msg) : undefined;

      return {
        nextIncident,
        nextAttached: latestAttached,
        nextSavedLiveMessages: nextSavedMsgs,
        nextSavedLiveAccounts: nextSavedAccs,
        appendDraft: {
          entryType: 'remove_message',
          targetId: messageId,
          claimedAt: msg?.claimedAt ?? null,
          payload: {
            incidentId: latestIncident.id,
            reason:
              'Removed from active case view (append-only entry preserved).',
            ...(provenanceLevel ? { provenanceLevel } : {}),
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
                mediaIds: deriveMediaIds(restoredIds, combinedMessagesRef.current),
                accountIds: deriveAccountIds(
                  restoredIds,
                  combinedMessagesRef.current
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
    setDismissedLeadIds(new Set());
    setUndoState(null);
    // Only reset in-memory demo Case state when no encrypted IndexedDB vault exists.
    if (!vaultInit) {
      const freshIncident = DEMO_INCIDENTS[0]!;
      casesRef.current = [freshIncident];
      activeCaseIdRef.current = freshIncident.id;
      savedLiveMessagesRef.current = {};
      savedLiveAccountsRef.current = {};
      incidentRef.current = freshIncident;
      attachedRef.current = {};
      setCases([freshIncident]);
      setActiveCaseId(freshIncident.id);
      setSavedLiveMessages({});
      setSavedLiveAccounts({});
      setAttachedMediaHashes({});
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
          <OfflineBanner
            isOnline={isOnline}
            updateAvailable={swUpdateAvailable}
            onApplyUpdate={() => swControllerRef.current?.applyPendingUpdate()}
          />
          {view === 'inbox' && (
            <InboxScreen
              accounts={allAccounts}
              messages={combinedMessages}
              media={caseMediaItems}
              savedMessageIds={incident.messageIds}
              viewState={inboxViewState}
              onViewStateChange={setInboxViewState}
              onToggleSaveMessage={handleToggleSaveMessage}
              detectionResults={reconciledDetectionResults}
              detectionMeta={detectionMeta}
              onDeviceAi={{
                status: mlStatus,
                runtime: mlRuntime,
                progress: mlProgress,
                error: mlError,
                lastLoadMs: mlLastLoadMs,
                onEnable: () => void handleEnableOnDeviceAi(),
                onCancel: handleCancelOnDeviceAi,
                onDisable: handleDisableOnDeviceAi,
              }}
              releasedMessageIds={releasedMessageIds}
              onToggleReleaseMessage={handleToggleReleaseMessage}
              onAddDemoMessage={handleAddDemoMessage}
              maskResetEpoch={maskResetEpoch}
              onDetailRevealChange={handleDetailRevealChange}
              telegram={{
                token: telegramToken,
                onTokenChange: (next) => {
                  setTelegramToken(next);
                  if (!next.trim()) {
                    setTelegramConnected(false);
                    setLiveMessages([]);
                    setLiveAccounts([]);
                    setLiveMediaItems([]);
                    setLiveMediaMeta({});
                    setLiveMediaPreviews({});
                    setLiveMediaImportErrors({});
                    setTelegramJoinLink(null);
                  }
                },
                connected: telegramConnected,
                busy: telegramBusy,
                error: telegramError,
                joinLink: telegramJoinLink,
                botUsername: telegramBotUsername,
                liveCount: visibleLiveMessages.length,
                onConnect: () => void handleConnectTelegram(),
                onDisconnect: clearTelegramSession,
                onRefresh: () => void pollTelegramOnce(),
                mediaMeta: liveMediaMeta,
                mediaPreviews: liveMediaPreviews,
                importedMediaIds: availableEncryptedMediaIds,
                fingerprintOnlyMediaIds: new Set(
                  Object.entries(attachedMediaHashes)
                    .filter(
                      ([id, info]) =>
                        (!info.incidentId || info.incidentId === incident.id) &&
                        !availableEncryptedMediaIds.has(id)
                    )
                    .map(([id]) => id)
                ),
                importingMediaId,
                importErrors: liveMediaImportErrors,
                onLoadImagePreview: (mediaId) =>
                  void handleLoadLiveImagePreview(mediaId),
                onImportImageToCase: (mediaId) =>
                  void handleImportLiveImageToCase(mediaId),
              }}
              chatImport={{
                busy: chatImportBusy,
                error: chatImportError,
                statusMessage: chatImportStatus,
                importedCount: importedChatMessages.length,
                warnings: chatImportWarnings,
                onImportFile: handleImportChatFile,
                onSaveImportedToCase: handleSaveImportedChatToCase,
                onClearImported: handleClearImportedChat,
              }}
              possibleConnections={{
                leads: inboxLeads,
                activeCaseTitle: incident.title,
                onAddLeadToActiveCase: handleAddLeadToActiveCase,
                onCreateCaseFromLead: handleCreateCaseFromLead,
                onDismissLead: handleDismissLead,
              }}
            />
          )}

          <ScreenErrorBoundary
            resetKey={`${view}:${activeLazyVersion}`}
            onRetry={() => {
              if (activeLazyView) {
                handleRetryLazyScreen(activeLazyView);
              }
            }}
            onBack={() => handleNavigate('inbox')}
          >
          <Suspense
            fallback={<VyraLoader variant="inline" label="Loading screen." />}
          >
            {view === 'case' && (
              <CaseScreen
                incident={incident}
                accounts={allAccounts}
                messages={combinedMessages}
                media={caseMediaItems}
                onRemoveMessage={handleRemoveMessageFromCase}
                onUpdateUserNote={handleUpdateUserNote}
                onGoToInbox={() => handleNavigate('inbox')}
                onRestoreDemoCase={handleRestoreDemoCase}
                onOpenComplaintHelper={() => handleNavigate('complaint')}
                onOpenAttackGraph={() => handleNavigate('graph')}
                onOpenEvidence={() => handleNavigate('evidence')}
                onOpenAiReview={() => handleNavigate('ai-review')}
                perceptualHashes={perceptualHashes}
                imageReuseMatches={imageReuseMatches}
                manipulationChecks={manipulationChecks}
                detectionResults={reconciledDetectionResults}
                releasedMessageIds={releasedMessageIds}
                onToggleReleaseMessage={handleToggleReleaseMessage}
                maskResetEpoch={maskResetEpoch}
                demoResetEpoch={demoResetEpoch}
                onDetailRevealChange={handleDetailRevealChange}
                accountLinks={accountLinks}
                cases={cases}
                activeCaseId={activeCaseId}
                onSelectCase={handleSelectCase}
                onCreateNewCase={handleCreateEmptyCase}
              />
            )}

            {view === 'evidence' && (
              <EvidenceScreen
                records={evidenceRecords}
                accounts={allAccounts}
                messages={combinedMessages}
                media={caseMediaItems}
                detectionResults={reconciledDetectionResults}
                releasedMessageIds={releasedMessageIds}
                onToggleReleaseMessage={handleToggleReleaseMessage}
                maskResetEpoch={maskResetEpoch}
                onDetailRevealChange={handleDetailRevealChange}
                activeIncidentId={incident.id}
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
                  availableEncryptedMediaIds,
                  storedMediaPreviews,
                  perceptualHashes,
                  imageReuseMatches,
                  manipulationChecks,
                  onOpenStoredMedia: handleOpenStoredMedia,
                  onCoverStoredMedia: handleCoverStoredMedia,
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
                messages={combinedMessages}
                detectionResults={reconciledDetectionResults}
                options={complaintOptions}
                onOptionsChange={setComplaintOptions}
                draftState={complaintDrafts}
                onDraftStateChange={setComplaintDrafts}
                onBackToCase={() => handleNavigate('case')}
                media={caseMediaItems}
                sealedEntries={sealedEntries}
                verification={verification}
                receiptStatus={receiptRow?.status ?? null}
                receiptServerTime={receiptRow?.receipt?.serverTime ?? null}
                signerFingerprint={signingKeyPair?.fingerprint ?? null}
                perceptualHashes={perceptualHashes}
                manipulationChecks={manipulationChecks}
                resetEpoch={maskResetEpoch}
                onOpenEvidence={() => handleNavigate('evidence')}
              />
            )}

            {view === 'graph' && (
              <AttackGraphScreen
                incident={incident}
                accounts={allAccounts}
                messages={combinedMessages}
                media={caseMediaItems}
                accountLinks={accountLinks}
                detectionResults={reconciledDetectionResults}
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
                messages={combinedMessages}
                detectionResults={reconciledDetectionResults}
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
          </Suspense>
          </ScreenErrorBoundary>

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
  const [authRetryVersion, setAuthRetryVersion] = useState(0);
  const AuthScreen = useMemo(() => {
    void authRetryVersion;
    return getOrCreateLazyScreen('auth');
  }, [authRetryVersion]);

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
    return (
      <ScreenErrorBoundary
        resetKey={`auth:${authRetryVersion}`}
        onRetry={() => {
          resetLazyScreen('auth');
          setAuthRetryVersion((v) => v + 1);
        }}
        onBack={() => setAuthMode(null)}
        backLabel="Back"
      >
        <Suspense
          fallback={
            <VyraLoader variant="inline" label="Loading sign-in screen." />
          }
        >
          <AuthScreen initialMode={authMode} />
        </Suspense>
      </ScreenErrorBoundary>
    );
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
