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
  type ChainVerificationResult,
  type SealedEvidenceEntry,
} from './crypto/chain';
import { exportEncryptedCasePack } from './crypto/package';
import type { DeviceSigningKeyPair } from './crypto/signing';
import {
  initializeVault,
  isVaultInitialized,
  loadEncryptedCaseState,
  loadEncryptedChainEntries,
  loadLatestReceipt,
  resetLocalVault,
  saveEncryptedCaseState,
  saveEncryptedChainEntries,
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
  restore: () => void;
}

function buildEvidenceRecordsFromIncident(
  incident: Incident,
  attachedMediaHashes: Record<
    string,
    { fileName: string; sizeBytes: number; sha256: string; attachedAt: string }
  >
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

export function App() {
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
  const [vaultInit, setVaultInit] = useState(false);
  const [vaultKey, setVaultKey] = useState<CryptoKey | null>(null);
  const [signingKeyPair, setSigningKeyPair] =
    useState<DeviceSigningKeyPair | null>(null);
  const [vaultBusy, setVaultBusy] = useState(false);
  const [vaultStatus, setVaultStatus] = useState<string | null>(null);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [sealedEntries, setSealedEntries] = useState<SealedEvidenceEntry[]>([]);
  const sealedEntriesRef = useRef<SealedEvidenceEntry[]>([]);
  sealedEntriesRef.current = sealedEntries;
  const [verification, setVerification] =
    useState<ChainVerificationResult | null>(null);
  const [receiptRow, setReceiptRow] = useState<StoredReceiptRow | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [attachedMediaHashes, setAttachedMediaHashes] = useState<
    Record<
      string,
      { fileName: string; sizeBytes: number; sha256: string; attachedAt: string }
    >
  >({});

  const switchRef = useRef<HTMLButtonElement | null>(null);
  const planeRef = useRef<FlyingPlaneHandle | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('light', isLight);
    return () => {
      document.documentElement.classList.remove('light');
    };
  }, [isLight]);

  useEffect(() => {
    if (typeof indexedDB === 'undefined') {
      return;
    }
    void isVaultInitialized()
      .then((exists) => setVaultInit(exists))
      .catch(() => setVaultInit(false));
  }, []);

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
      history.replaceState(null, '', window.location.pathname + window.location.search);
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

  async function persistCaseChange(
    nextIncident: Incident,
    nextAttached: typeof attachedMediaHashes,
    appendDraft?: {
      entryType: 'add_message' | 'remove_message' | 'attach_media' | 'update_note';
      targetId: string;
      claimedAt: string | null;
      payload: Record<string, unknown>;
      mediaHashes?: Record<string, string | null>;
    }
  ) {
    if (!vaultKey) {
      return;
    }
    try {
      await saveEncryptedCaseState(vaultKey, {
        messageIds: nextIncident.messageIds,
        userNote: nextIncident.userNote,
        updatedAt: nextIncident.updatedAt,
        attachedMediaHashes: nextAttached,
      });
      if (appendDraft) {
        const currentChain = sealedEntriesRef.current;
        const permanentId = `rec-${String(currentChain.length + 1).padStart(4, '0')}`;
        const entry = await appendChainEntry(currentChain, {
          id: permanentId,
          entryType: appendDraft.entryType,
          targetId: appendDraft.targetId,
          claimedAt: appendDraft.claimedAt,
          importedAt: new Date().toISOString(),
          payload: appendDraft.payload,
          mediaHashes: appendDraft.mediaHashes ?? {},
        });
        const nextChain = [...currentChain, entry];
        sealedEntriesRef.current = nextChain;
        await saveEncryptedChainEntries(vaultKey, nextChain);
        setSealedEntries(nextChain);
        setVerification(
          await verifyEvidenceChain(nextChain, {
            recordCount: nextChain.length,
            latestHash: entry.recordHash,
          })
        );
      }
    } catch {
      setVaultError('Could not save encrypted update to IndexedDB.');
    }
  }

  async function handleSetupVault(passphrase: string) {
    setVaultBusy(true);
    setVaultError(null);
    setVaultStatus(null);
    try {
      const { key, signingKeyPair: pair } = await initializeVault(passphrase);
      setVaultInit(true);
      setVaultKey(key);
      setSigningKeyPair(pair);
      await saveEncryptedCaseState(key, {
        messageIds: incident.messageIds,
        userNote: incident.userNote,
        updatedAt: incident.updatedAt,
        attachedMediaHashes,
      });
      setVaultStatus('Encrypted vault created. Future changes persist after refresh.');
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
      const savedCase = await loadEncryptedCaseState(key);
      const savedEntries = await loadEncryptedChainEntries(key);
      const latestReceipt = await loadLatestReceipt();

      setVaultKey(key);
      setSigningKeyPair(pair);
      setSealedEntries(savedEntries);
      setReceiptRow(latestReceipt);

      if (savedCase) {
        const nextAccountIds = Array.from(
          new Set(
            savedCase.messageIds
              .map((id) => DEMO_MESSAGES.find((m) => m.id === id))
              .filter((msg) => msg && msg.direction === 'incoming')
              .map((msg) => msg!.accountId)
          )
        );
        const nextMediaIds = deriveMediaIds(savedCase.messageIds);
        setIncident({
          ...incident,
          messageIds: savedCase.messageIds,
          mediaIds: nextMediaIds,
          accountIds: nextAccountIds,
          userNote: savedCase.userNote,
          updatedAt: savedCase.updatedAt,
        });
        setAttachedMediaHashes(savedCase.attachedMediaHashes ?? {});
      }

      if (savedEntries.length > 0) {
        setVerification(
          await verifyEvidenceChain(savedEntries, {
            recordCount: savedEntries.length,
            latestHash: savedEntries[savedEntries.length - 1]!.recordHash,
          })
        );
      } else {
        setVerification(null);
      }
      setVaultStatus('Vault unlocked.');
    } catch (err) {
      setVaultError(
        err instanceof Error ? err.message : 'Incorrect passphrase.'
      );
    } finally {
      setVaultBusy(false);
    }
  }

  function handleLockVault() {
    setVaultKey(null);
    setSigningKeyPair(null);
    setSealedEntries([]);
    setVerification(null);
    setVaultStatus('Vault locked. Passphrase key cleared from memory.');
    setVaultError(null);
  }

  async function handleResetVault() {
    setVaultBusy(true);
    setVaultError(null);
    try {
      await resetLocalVault();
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
    if (!vaultKey) {
      return;
    }
    setVaultBusy(true);
    setVaultError(null);
    setVaultStatus(null);
    try {
      const nextChain = [...sealedEntries];
      const existingTargets = new Set(
        nextChain
          .filter((e) => e.entryType === 'add_message')
          .map((e) => e.targetId)
      );
      const nowIso = new Date().toISOString();

      for (const msgId of incident.messageIds) {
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
        const entry = await appendChainEntry(nextChain, {
          id: `rec-${String(nextChain.length + 1).padStart(4, '0')}`,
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
        nextChain.push(entry);
      }

      if (nextChain.length === 0) {
        const entry = await appendChainEntry(nextChain, {
          id: 'rec-0001',
          entryType: 'update_note',
          targetId: incident.id,
          claimedAt: null,
          importedAt: nowIso,
          payload: { userNote: incident.userNote },
          mediaHashes: {},
        });
        nextChain.push(entry);
      }

      await saveEncryptedChainEntries(vaultKey, nextChain);
      setSealedEntries(nextChain);
      const latestHash = nextChain[nextChain.length - 1]!.recordHash;
      const result = await verifyEvidenceChain(nextChain, {
        recordCount: nextChain.length,
        latestHash,
      });
      setVerification(result);
      setVaultStatus(`Sealed ${nextChain.length} append-only records in IndexedDB.`);
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Failed to seal chain.');
    } finally {
      setVaultBusy(false);
    }
  }

  async function handleRetryTimestamp() {
    if (sealedEntries.length === 0) {
      return;
    }
    setVaultBusy(true);
    setReceiptError(null);
    const latestHash = sealedEntries[sealedEntries.length - 1]!.recordHash;
    const attempt = await requestChainTimestamp(latestHash);
    const row: StoredReceiptRow = {
      id: 'latest',
      chainHash: latestHash,
      recordCount: sealedEntries.length,
      status: attempt.status,
      receipt: attempt.receipt,
      lastAttemptAt: new Date().toISOString(),
    };
    await saveLatestReceipt(row);
    setReceiptRow(row);
    setReceiptError(attempt.error);
    setVaultBusy(false);
  }

  async function handleExportEncryptedPack(exportPassphrase: string) {
    if (!signingKeyPair || sealedEntries.length === 0) {
      return;
    }
    setVaultBusy(true);
    setVaultError(null);
    try {
      const envelope = await exportEncryptedCasePack(
        sealedEntries,
        signingKeyPair,
        receiptRow?.receipt ?? null,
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
      setVaultStatus('Exported encrypted signed case package.');
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setVaultBusy(false);
    }
  }

  async function handleAttachRealMediaFile(file: File) {
    if (!vaultKey) {
      return;
    }
    setVaultBusy(true);
    setVaultError(null);
    try {
      const buffer = await file.arrayBuffer();
      const sha256 = await hashBytes(buffer);
      const attachedAt = new Date().toISOString();
      const id = `real-media-${Object.keys(attachedMediaHashes).length + 1}`;
      const nextAttached = {
        ...attachedMediaHashes,
        [id]: {
          fileName: file.name,
          sizeBytes: file.size,
          sha256,
          attachedAt,
        },
      };
      setAttachedMediaHashes(nextAttached);
      await persistCaseChange(incident, nextAttached, {
        entryType: 'attach_media',
        targetId: id,
        claimedAt: null,
        payload: { fileName: file.name, sizeBytes: file.size },
        mediaHashes: { [file.name]: sha256 },
      });
      setVaultStatus(`Hashed real file bytes for ${file.name} and appended to chain.`);
    } catch {
      setVaultError('Could not hash the selected image file.');
    } finally {
      setVaultBusy(false);
    }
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

  function handleToggleSaveMessage(messageId: string) {
    const previous = incident;
    const exists = incident.messageIds.includes(messageId);
    const msg = DEMO_MESSAGES.find((m) => m.id === messageId);
    const nextMessageIds = exists
      ? incident.messageIds.filter((id) => id !== messageId)
      : [...incident.messageIds, messageId];
    const nextMediaIds = deriveMediaIds(nextMessageIds);
    const nextAccountIds = Array.from(
      new Set(
        nextMessageIds
          .map((id) => DEMO_MESSAGES.find((m) => m.id === id))
          .filter((item) => item && item.direction === 'incoming')
          .map((item) => item!.accountId)
      )
    );

    const nextIncident: Incident = {
      ...incident,
      messageIds: nextMessageIds,
      mediaIds: nextMediaIds,
      accountIds: nextAccountIds,
      updatedAt: new Date().toISOString(),
    };

    setIncident(nextIncident);
    void persistCaseChange(nextIncident, attachedMediaHashes, {
      entryType: exists ? 'remove_message' : 'add_message',
      targetId: messageId,
      claimedAt: msg?.claimedAt ?? null,
      payload: exists
        ? { reason: 'Removed from active case view (append-only entry preserved).' }
        : {
            accountId: msg?.accountId ?? '',
            text: msg?.text ?? '',
            language: msg?.language ?? 'en',
          },
    });

    setUndoState({
      label: exists ? 'Removed message from case.' : 'Saved message to case.',
      restore: () => {
        setIncident(previous);
        setUndoState(null);
        void persistCaseChange(previous, attachedMediaHashes, {
          entryType: exists ? 'add_message' : 'remove_message',
          targetId: messageId,
          claimedAt: msg?.claimedAt ?? null,
          payload: { reason: 'Undo action recorded as new append-only entry.' },
        });
      },
    });
  }

  function handleUpdateUserNote(nextNote: string) {
    const previous = incident;
    const nextIncident: Incident = {
      ...incident,
      userNote: nextNote,
      updatedAt: new Date().toISOString(),
    };
    setIncident(nextIncident);
    void persistCaseChange(nextIncident, attachedMediaHashes, {
      entryType: 'update_note',
      targetId: incident.id,
      claimedAt: null,
      payload: { userNote: nextNote },
    });
    setUndoState({
      label: 'Updated your private note.',
      restore: () => {
        setIncident(previous);
        setUndoState(null);
        void persistCaseChange(previous, attachedMediaHashes, {
          entryType: 'update_note',
          targetId: incident.id,
          claimedAt: null,
          payload: { userNote: previous.userNote },
        });
      },
    });
  }

  function handleRestoreDemoCase() {
    const previous = incident;
    const restored = DEMO_INCIDENTS[0]!;
    setIncident(restored);
    void persistCaseChange(restored, attachedMediaHashes);
    setUndoState({
      label: 'Restored demo messages to the case.',
      restore: () => {
        setIncident(previous);
        setUndoState(null);
        void persistCaseChange(previous, attachedMediaHashes);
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
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={undoState.restore}
                >
                  Undo
                </button>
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
