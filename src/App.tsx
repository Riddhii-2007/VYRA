import { useEffect, useMemo, useRef, useState } from 'react';
import { AppShell } from './components/AppShell';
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
import type { EvidenceRecord, Incident, ScreenId } from './types/domain';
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
  appendEncryptedChainEntriesWithSummary,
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
} from './screens/InboxScreen';
import { CaseScreen } from './screens/CaseScreen';
import { EvidenceScreen } from './screens/EvidenceScreen';
import { VerifierScreen } from './screens/VerifierScreen';

type AppView = 'intro' | ScreenId | 'verify';

interface UndoState {
  label: string;
  restore?: () => void;
}

interface AttachedMediaMap {
  [id: string]: {
    fileName: string;
    sizeBytes: number;
    sha256: string;
    attachedAt: string;
  };
}

export interface AppProps {
  /** Optional override used only by tests to simulate vault check / lock states. */
  initialVaultState?: {
    ready: boolean;
    exists: boolean;
  };
}

function buildEvidenceRecordsFromIncident(
  incident: Incident,
  attachedMediaHashes: AttachedMediaMap
): EvidenceRecord[] {
  const messageRecords: EvidenceRecord[] = incident.messageIds
    .map((messageId, index): EvidenceRecord | null => {
      const msg = DEMO_MESSAGES.find((m) => m.id === messageId);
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

function deriveAccountIds(messageIds: string[]): string[] {
  return Array.from(
    new Set(
      messageIds
        .map((id) => DEMO_MESSAGES.find((m) => m.id === id))
        .filter((item) => item && item.direction === 'incoming')
        .map((item) => item!.accountId)
    )
  );
}

function deriveMediaIds(messageIds: string[]): string[] {
  const mediaIds = new Set<string>();
  for (const id of messageIds) {
    const msg = DEMO_MESSAGES.find((m) => m.id === id);
    if (!msg) {
      continue;
    }
    for (const mediaId of msg.mediaIds) {
      mediaIds.add(mediaId);
    }
  }
  return Array.from(mediaIds);
}

export function App({ initialVaultState }: AppProps = {}) {
  const [view, setView] = useState<AppView>(() =>
    typeof window !== 'undefined' && window.location.hash === '#verify'
      ? 'verify'
      : 'intro'
  );
  const [isLight, setIsLight] = useState(false);
  const [incident, setIncident] = useState<Incident>(() => DEMO_INCIDENTS[0]!);
  const [inboxViewState, setInboxViewState] = useState<InboxViewState>(
    INITIAL_INBOX_VIEW_STATE
  );
  const [undoState, setUndoState] = useState<UndoState | null>(null);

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

  // Refs keep queued writes consistent across rapid actions, undo, lock, and reset
  const writeQueueRef = useRef(createWriteQueue());
  const sealedEntriesRef = useRef<SealedEvidenceEntry[]>([]);
  const incidentRef = useRef<Incident>(incident);
  const attachedRef = useRef<AttachedMediaMap>(attachedMediaHashes);
  const vaultKeyRef = useRef<CryptoKey | null>(vaultKey);
  const signingPairRef = useRef<DeviceSigningKeyPair | null>(signingKeyPair);

  sealedEntriesRef.current = sealedEntries;
  incidentRef.current = incident;
  attachedRef.current = attachedMediaHashes;
  vaultKeyRef.current = vaultKey;
  signingPairRef.current = signingKeyPair;

  const switchRef = useRef<HTMLButtonElement | null>(null);
  const planeRef = useRef<FlyingPlaneHandle | null>(null);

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
      }
    };
    window.addEventListener('hashchange', syncHash);
    return () => window.removeEventListener('hashchange', syncHash);
  }, []);

  const threadCount = useMemo(
    () => new Set(DEMO_MESSAGES.map((m) => m.threadId)).size,
    []
  );

  const evidenceRecords = useMemo(
    () => buildEvidenceRecordsFromIncident(incident, attachedMediaHashes),
    [incident, attachedMediaHashes]
  );

  function handleNavigate(nextView: AppView) {
    planeRef.current?.cancelFlight();
    if (nextView === 'verify') {
      window.location.hash = 'verify';
    } else if (window.location.hash === '#verify') {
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

  /**
   * Blocks case edits while checking whether a vault exists OR while an
   * existing vault is locked so unencrypted/unsaved changes cannot drift.
   */
  function ensureCanModifyCase(): boolean {
    if (!vaultReady) {
      const msg =
        'Checking local vault status. Please wait a moment before making changes.';
      setVaultError(msg);
      setUndoState({ label: msg });
      return false;
    }
    if (vaultInit && !vaultKeyRef.current) {
      const msg =
        'Vault is locked. Unlock your vault in Evidence before making changes.';
      setVaultError(msg);
      setUndoState({ label: msg });
      return false;
    }
    return true;
  }

  async function runCaseWrite(params: {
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
  }): Promise<boolean> {
    const key = vaultKeyRef.current;
    const pair = signingPairRef.current;

    if (!key || !pair) {
      // No vault exists yet: update in-memory Stage 1 state only
      incidentRef.current = params.nextIncident;
      attachedRef.current = params.nextAttached;
      setIncident(params.nextIncident);
      setAttachedMediaHashes(params.nextAttached);
      setUndoState({
        label: params.successLabel,
        restore: params.undoAction,
      });
      return true;
    }

    return writeQueueRef.current.enqueue(async () => {
      const activeKey = vaultKeyRef.current;
      const activePair = signingPairRef.current;
      if (!activeKey || !activePair) {
        const msg =
          'Vault is locked. Unlock your vault in Evidence before making changes.';
        setVaultError(msg);
        setUndoState({ label: msg });
        return false;
      }
      try {
        // Save encrypted case state first (private note lives ONLY here)
        await saveEncryptedCaseState(activeKey, {
          messageIds: params.nextIncident.messageIds,
          userNote: params.nextIncident.userNote,
          updatedAt: params.nextIncident.updatedAt,
          attachedMediaHashes: params.nextAttached,
        });

        if (params.appendDraft) {
          const currentChain = sealedEntriesRef.current;
          const permanentId = `rec-${String(currentChain.length + 1).padStart(4, '0')}`;
          const entry = await appendChainEntry(currentChain, {
            id: permanentId,
            entryType: params.appendDraft.entryType,
            targetId: params.appendDraft.targetId,
            claimedAt: params.appendDraft.claimedAt,
            importedAt: new Date().toISOString(),
            payload: params.appendDraft.payload,
            mediaHashes: params.appendDraft.mediaHashes ?? {},
          });
          const nextChain = [...currentChain, entry];

          // Atomically append row and update signed summary in one IndexedDB transaction
          await appendEncryptedChainEntriesWithSummary(
            activeKey,
            activePair,
            [entry],
            nextChain.length,
            entry.recordHash
          );

          sealedEntriesRef.current = nextChain;
          setSealedEntries(nextChain);
          setVerification(
            await verifyEvidenceChain(nextChain, {
              recordCount: nextChain.length,
              latestHash: entry.recordHash,
            })
          );
        }

        // Only update React UI state AFTER IndexedDB writes succeed
        incidentRef.current = params.nextIncident;
        attachedRef.current = params.nextAttached;
        setIncident(params.nextIncident);
        setAttachedMediaHashes(params.nextAttached);
        setVaultError(null);
        setUndoState({
          label: params.successLabel,
          restore: params.undoAction,
        });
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
      setVaultInit(true);
      setVaultKey(key);
      setSigningKeyPair(pair);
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
      setVaultKey(key);
      setSigningKeyPair(pair);
      setSealedEntries(savedEntries);
      setReceiptRow(latestReceipt);
      setVerification(check);

      if (savedCase) {
        const nextIncident: Incident = {
          ...incidentRef.current,
          messageIds: savedCase.messageIds,
          mediaIds: deriveMediaIds(savedCase.messageIds),
          accountIds: deriveAccountIds(savedCase.messageIds),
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
        setVaultError(check.reason ?? 'Stored chain failed verification on unlock.');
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

  function handleLockVault() {
    setVaultBusy(true);
    void writeQueueRef.current.whenIdle().then(() => {
      vaultKeyRef.current = null;
      signingPairRef.current = null;
      sealedEntriesRef.current = [];
      setVaultKey(null);
      setSigningKeyPair(null);
      setSealedEntries([]);
      setVerification(null);
      setVaultStatus('Vault locked. Passphrase key cleared from memory.');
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
      setVaultInit(false);
      setVaultKey(null);
      setSigningKeyPair(null);
      setSealedEntries([]);
      setVerification(null);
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
    if (!vaultKeyRef.current || !signingPairRef.current) {
      return;
    }
    setVaultBusy(true);
    setVaultError(null);
    setVaultStatus(null);
    try {
      await writeQueueRef.current.enqueue(async () => {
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
          const msg = DEMO_MESSAGES.find((m) => m.id === msgId);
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

        // If nothing new needs sealing, create NO entry and tell the user clearly
        if (newEntries.length === 0) {
          setVaultStatus(
            'Nothing new to seal. All saved messages are already in the chain.'
          );
          return;
        }

        const latestHash = workingChain[workingChain.length - 1]!.recordHash;
        await appendEncryptedChainEntriesWithSummary(
          key,
          pair,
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
      const currentAttached = attachedRef.current;
      const id = `real-media-${Object.keys(currentAttached).length + 1}`;
      const nextAttached: AttachedMediaMap = {
        ...currentAttached,
        [id]: {
          fileName: file.name,
          sizeBytes: file.size,
          sha256,
          attachedAt,
        },
      };
      const saved = await runCaseWrite({
        nextIncident: incidentRef.current,
        nextAttached,
        appendDraft: {
          entryType: 'attach_media',
          targetId: id,
          claimedAt: null,
          payload: { fileName: file.name, sizeBytes: file.size },
          mediaHashes: { [file.name]: sha256 },
        },
        successLabel: `Hashed real file bytes for ${file.name} and appended to chain.`,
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

  function handleToggleSaveMessage(messageId: string) {
    if (!ensureCanModifyCase()) {
      return;
    }
    const previous = incidentRef.current;
    const exists = previous.messageIds.includes(messageId);
    const msg = DEMO_MESSAGES.find((m) => m.id === messageId);
    const nextMessageIds = exists
      ? previous.messageIds.filter((id) => id !== messageId)
      : [...previous.messageIds, messageId];

    const nextIncident: Incident = {
      ...previous,
      messageIds: nextMessageIds,
      mediaIds: deriveMediaIds(nextMessageIds),
      accountIds: deriveAccountIds(nextMessageIds),
      updatedAt: new Date().toISOString(),
    };

    void runCaseWrite({
      nextIncident,
      nextAttached: attachedRef.current,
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
        if (!ensureCanModifyCase()) {
          return;
        }
        void runCaseWrite({
          nextIncident: previous,
          nextAttached: attachedRef.current,
          appendDraft: {
            entryType: exists ? 'add_message' : 'remove_message',
            targetId: messageId,
            claimedAt: msg?.claimedAt ?? null,
            payload: {
              reason: 'Undo action recorded as new append-only entry.',
            },
          },
          successLabel: 'Undid last case change.',
        });
      },
    });
  }

  function handleUpdateUserNote(nextNote: string) {
    if (!ensureCanModifyCase()) {
      return;
    }
    const previous = incidentRef.current;
    const nextIncident: Incident = {
      ...previous,
      userNote: nextNote,
      updatedAt: new Date().toISOString(),
    };
    // Private note is persisted ONLY in encrypted caseState, never in chain entries or exports
    void runCaseWrite({
      nextIncident,
      nextAttached: attachedRef.current,
      successLabel: 'Updated your private note.',
      undoAction: () => {
        if (!ensureCanModifyCase()) {
          return;
        }
        void runCaseWrite({
          nextIncident: previous,
          nextAttached: attachedRef.current,
          successLabel: 'Restored previous private note.',
        });
      },
    });
  }

  function handleRestoreDemoCase() {
    if (!ensureCanModifyCase()) {
      return;
    }
    const previous = incidentRef.current;
    const restored = DEMO_INCIDENTS[0]!;
    void runCaseWrite({
      nextIncident: restored,
      nextAttached: attachedRef.current,
      successLabel: 'Restored demo messages to the case.',
      undoAction: () => {
        if (!ensureCanModifyCase()) {
          return;
        }
        void runCaseWrite({
          nextIncident: previous,
          nextAttached: attachedRef.current,
          successLabel: 'Undid restore.',
        });
      },
    });
  }

  return (
    <>
      {view === 'intro' ? (
        <IntroScreen
          isLight={isLight}
          switchRef={switchRef}
          onToggleClick={handleSwitchClick}
          onSkipToInbox={() => handleNavigate('inbox')}
        />
      ) : (
        <AppShell
          activeScreen={view === 'verify' ? 'evidence' : view}
          onSelectScreen={handleNavigate}
          onOpenIntro={() => handleNavigate('intro')}
          threadCount={threadCount}
          caseMessageCount={incident.messageIds.length}
          evidenceCount={evidenceRecords.length}
          isLight={isLight}
          switchRef={switchRef}
          onToggleClick={handleSwitchClick}
        >
          {view === 'inbox' && (
            <InboxScreen
              accounts={DEMO_ACCOUNTS}
              messages={DEMO_MESSAGES}
              media={DEMO_MEDIA}
              savedMessageIds={incident.messageIds}
              viewState={inboxViewState}
              onViewStateChange={setInboxViewState}
              onToggleSaveMessage={handleToggleSaveMessage}
            />
          )}

          {view === 'case' && (
            <CaseScreen
              incident={incident}
              accounts={DEMO_ACCOUNTS}
              messages={DEMO_MESSAGES}
              media={DEMO_MEDIA}
              onRemoveMessage={handleToggleSaveMessage}
              onUpdateUserNote={handleUpdateUserNote}
              onGoToInbox={() => handleNavigate('inbox')}
              onRestoreDemoCase={handleRestoreDemoCase}
            />
          )}

          {view === 'evidence' && (
            <EvidenceScreen
              records={evidenceRecords}
              accounts={DEMO_ACCOUNTS}
              messages={DEMO_MESSAGES}
              media={DEMO_MEDIA}
              vault={{
                initialized: vaultInit,
                unlocked: Boolean(vaultKey),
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
              }}
            />
          )}

          {view === 'verify' && (
            <VerifierScreen
              onBackToEvidence={() => handleNavigate('evidence')}
            />
          )}

          {undoState && (
            <div className="undo-bar" role="status" aria-live="polite">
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
        </AppShell>
      )}

      <FlyingPlaneController
        ref={planeRef}
        isLight={isLight}
        onToggleTheme={handleToggleTheme}
        switchRef={switchRef}
        mode={view === 'intro' ? 'intro' : 'app'}
      />
    </>
  );
}
