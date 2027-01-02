import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import type {
  Account,
  EvidenceRecord,
  MediaItem,
  Message,
  ProvenanceLevel,
} from '../types/domain';

function formatProvenanceLevel(level: ProvenanceLevel): string {
  if (level === 'IMPORTED_EXPORT') {
    return 'Imported from relay or export';
  }
  if (level === 'USER_SUBMITTED') {
    return 'Entered by you';
  }
  return 'Simulated capture';
}

function formatProvenanceLabel(record: EvidenceRecord): string {
  const level: ProvenanceLevel =
    record.provenanceLevel ??
    (record.isSimulated ? 'SIMULATED_CAPTURE' : 'USER_SUBMITTED');
  return formatProvenanceLevel(level);
}
import {
  FORENSIC_SIGNAL_LABELS,
  MANIPULATION_VERDICT_LABELS,
  type StoredManipulationCheck,
} from '../media/imageForensics';
import {
  IMAGE_REUSE_NON_PROOF_NOTE,
  type ImageReuseMatch,
} from '../linking/imageReuse';
import {
  REMOVAL_WARNING_TEXT,
  type ChainVerificationResult,
  type SealedEvidenceEntry,
} from '../crypto/chain-types';
import { formatFullTime } from '../utils/format';
import { VyraLoader } from '../components/VyraLoader';
import { MaskedMessageText } from '../components/MaskedMessageText';
import { ProtectedMessageGate } from '../components/ProtectedMessageGate';
import { EvidenceChainView } from '../components/EvidenceChainView';
import {
  CATEGORY_LABELS,
  formatInferenceMs,
  type MessageDetectionResult,
} from '../detection/types';
import type { ScreenLoadState } from './InboxScreen';

export interface StoredMediaPreviewState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  dataUrl?: string;
  width?: number;
  height?: number;
  mimeType?: string;
  integrityFailed?: boolean;
  error?: string;
}

export interface EvidenceVaultProps {
  initialized: boolean;
  unlocked: boolean;
  integrityFailed?: boolean;
  busy: boolean;
  statusMessage: string | null;
  errorMessage: string | null;
  signerFingerprint: string | null;
  sealedEntries: SealedEvidenceEntry[];
  verification: ChainVerificationResult | null;
  receiptStatus: 'timestamped' | 'not_timestamped' | null;
  receiptServerTime: string | null;
  receiptError: string | null;
  availableEncryptedMediaIds?: Set<string>;
  storedMediaPreviews?: Record<string, StoredMediaPreviewState>;
  perceptualHashes?: Record<
    string,
    { hash: string | null; error: string | null }
  >;
  imageReuseMatches?: Record<string, ImageReuseMatch[]>;
  manipulationChecks?: Record<string, StoredManipulationCheck | null>;
  onOpenStoredMedia?: (mediaId: string, expectedSha256: string | null) => Promise<void>;
  onCoverStoredMedia?: (mediaId: string) => void;
  onSetupVault: (passphrase: string) => Promise<void>;
  onUnlockVault: (passphrase: string) => Promise<void>;
  onLockVault: () => void;
  onResetVault: () => Promise<void>;
  onSealChain: () => Promise<void>;
  onRetryTimestamp: () => Promise<void>;
  onExportEncryptedPack: (exportPassphrase: string) => Promise<void>;
  onAttachRealMediaFile: (file: File) => Promise<void>;
  onOpenVerifier: () => void;
  onOpenDemo?: () => void;
}

interface EvidenceScreenProps {
  records: EvidenceRecord[];
  accounts: Account[];
  messages: Message[];
  media: MediaItem[];
  loadState?: ScreenLoadState;
  errorMessage?: string;
  onRetry?: () => void;
  vault?: EvidenceVaultProps;
  detectionResults?: Map<string, MessageDetectionResult>;
  releasedMessageIds?: Set<string>;
  onToggleReleaseMessage?: (messageId: string) => void;
  maskResetEpoch?: number;
  onDetailRevealChange?: (hasRevealed: boolean) => void;
  activeIncidentId?: string;
}

function shortHash(hash: string | null): string {
  if (!hash) {
    return 'Not hashed yet';
  }
  return `${hash.slice(0, 10)}...${hash.slice(-6)}`;
}

function safeMediaFileName(raw: string | null | undefined): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  return trimmed.length > 0 ? trimmed : 'Unnamed image';
}

export function EvidenceScreen({
  records,
  accounts,
  messages,
  media,
  loadState = 'ready',
  errorMessage,
  onRetry,
  vault,
  detectionResults,
  releasedMessageIds,
  onToggleReleaseMessage,
  maskResetEpoch = 0,
  onDetailRevealChange,
  activeIncidentId,
}: EvidenceScreenProps) {
  const [typeFilter, setTypeFilter] = useState<'all' | 'message' | 'media'>('all');
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
  const [vaultPassphrase, setVaultPassphrase] = useState('');

  useEffect(() => {
    setSelectedRecordId(null);
  }, [activeIncidentId]);
  const [exportPassphrase, setExportPassphrase] = useState('');
  const [showExportBox, setShowExportBox] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [copiedFp, setCopiedFp] = useState(false);

  const accountById = useMemo(
    () => new Map(accounts.map((acc) => [acc.id, acc])),
    [accounts]
  );
  const messageById = useMemo(
    () => new Map(messages.map((msg) => [msg.id, msg])),
    [messages]
  );
  const mediaById = useMemo(
    () => new Map(media.map((item) => [item.id, item])),
    [media]
  );

  const sealedByTarget = useMemo(() => {
    const map = new Map<string, SealedEvidenceEntry>();
    if (!vault) {
      return map;
    }
    for (const entry of vault.sealedEntries) {
      if (activeIncidentId) {
        const entryIncidentId =
          typeof entry.payload.incidentId === 'string'
            ? entry.payload.incidentId
            : undefined;
        // Scope sealed entry matches to the active case when tagged.
        if (entryIncidentId && entryIncidentId !== activeIncidentId) {
          continue;
        }
      }
      map.set(entry.targetId, entry);
    }
    return map;
  }, [vault, activeIncidentId]);

  const filteredRecords = useMemo(() => {
    if (typeFilter === 'all') {
      return records;
    }
    return records.filter((rec) => rec.sourceType === typeFilter);
  }, [records, typeFilter]);

  const selectedRecord = useMemo(
    () => filteredRecords.find((r) => r.id === selectedRecordId) ?? null,
    [filteredRecords, selectedRecordId]
  );

  const selectedSealed = selectedRecord
    ? sealedByTarget.get(selectedRecord.sourceId) ?? null
    : null;

  const { heldMessageIds, heldMediaIds } = useMemo(() => {
    const msgSet = new Set<string>();
    const medSet = new Set<string>();
    for (const msg of messages) {
      const msgHeld =
        detectionResults?.get(msg.id)?.action === 'hold' &&
        !(releasedMessageIds?.has(msg.id) ?? false);
      if (msgHeld) {
        msgSet.add(msg.id);
        // Fail closed: mask display filenames if any referencing message stays held.
        for (const mediaId of msg.mediaIds) {
          medSet.add(mediaId);
        }
      }
    }
    return { heldMessageIds: msgSet, heldMediaIds: medSet };
  }, [messages, detectionResults, releasedMessageIds]);

  function isHeldRecord(record: EvidenceRecord): boolean {
    if (record.sourceType !== 'message') {
      return false;
    }
    return (
      detectionResults?.get(record.sourceId)?.action === 'hold' &&
      !releasedMessageIds?.has(record.sourceId)
    );
  }

  function isHeldMediaRecord(record: EvidenceRecord): boolean {
    return record.sourceType === 'media' && heldMediaIds.has(record.sourceId);
  }

  function describeSource(record: EvidenceRecord): string {
    if (record.sourceType === 'message') {
      const msg = messageById.get(record.sourceId);
      if (!msg) {
        return record.sourceId;
      }
      const acc = accountById.get(msg.accountId);
      const label = acc ? `${acc.displayName} (${acc.handle})` : msg.accountId;
      return isHeldRecord(record) ? `${label} · Held in Protected View` : label;
    }
    if (heldMediaIds.has(record.sourceId)) {
      return 'Held image (Protected View)';
    }
    const item = mediaById.get(record.sourceId);
    return item ? safeMediaFileName(item.fileName) : record.sourceId;
  }

  async function handleVaultSubmit() {
    if (!vault || !vaultPassphrase) {
      return;
    }
    if (vault.initialized) {
      await vault.onUnlockVault(vaultPassphrase);
    } else {
      await vault.onSetupVault(vaultPassphrase);
    }
    setVaultPassphrase('');
  }

  async function handleCopyFingerprint() {
    if (!vault?.signerFingerprint) {
      return;
    }
    try {
      await navigator.clipboard.writeText(vault.signerFingerprint);
      setCopiedFp(true);
      window.setTimeout(() => setCopiedFp(false), 2000);
    } catch {
      setCopiedFp(false);
    }
  }

  async function handleMediaChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file || !vault) {
      return;
    }
    await vault.onAttachRealMediaFile(file);
    event.target.value = '';
  }

  async function handleExportSubmit() {
    if (!vault || !exportPassphrase) {
      return;
    }
    await vault.onExportEncryptedPack(exportPassphrase);
    setExportPassphrase('');
    setShowExportBox(false);
  }

  const latestEntry =
    vault && vault.sealedEntries.length > 0
      ? vault.sealedEntries[vault.sealedEntries.length - 1]!
      : null;

  return (
    <section aria-labelledby="evidence-heading">
      <div className="screen-header">
        <div>
          <h1 id="evidence-heading">Evidence log</h1>
          <p className="screen-subtitle">
            Claimed message times stay separate from when VYRA imported each
            record. Provenance records how an item entered VYRA
            (SIMULATED_CAPTURE, IMPORTED_EXPORT, USER_SUBMITTED) and is not
            proof of authenticity.
          </p>
        </div>
        <span className="sim-note">Simulated environment</span>
      </div>

      {vault && (
        <div className="state-panel mt-5" style={{ maxWidth: '100%' }}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3>
              {vault.unlocked
                ? 'Encrypted evidence vault unlocked'
                : vault.initialized
                  ? 'Unlock encrypted evidence vault'
                  : 'Set up encrypted evidence vault'}
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              {vault.onOpenDemo && (
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
                  onClick={vault.onOpenDemo}
                >
                  Open demo walkthrough
                </button>
              )}
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                onClick={vault.onOpenVerifier}
              >
                Open verifier
              </button>
            </div>
          </div>

          {!vault.unlocked ? (
            <>
              <p
                className="mt-2"
                style={{ color: 'var(--muted)', fontSize: 'var(--text-sm)' }}
              >
                {vault.initialized
                  ? 'Enter your vault passphrase to decrypt saved records, case changes, and your private note.'
                  : 'Records, case changes, and your private note are encrypted on this device with AES-GCM (PBKDF2-SHA256, 600,000 iterations). If you forget this passphrase, VYRA cannot recover your encrypted vault.'}
              </p>

              <div className="mt-3 flex flex-wrap items-end gap-3">
                <div className="filter-field" style={{ flex: '1 1 220px', maxWidth: '340px' }}>
                  <label htmlFor="vault-passphrase" className="filter-label">
                    Vault passphrase
                  </label>
                  <input
                    id="vault-passphrase"
                    type="password"
                    className="field-input"
                    value={vaultPassphrase}
                    onChange={(e) => setVaultPassphrase(e.target.value)}
                    autoComplete="off"
                    placeholder={
                      vault.initialized
                        ? 'Enter your vault passphrase'
                        : 'At least 12 characters'
                    }
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={
                    vault.busy ||
                    vaultPassphrase.length < (vault.initialized ? 1 : 12)
                  }
                  onClick={() => void handleVaultSubmit()}
                >
                  {vault.busy
                    ? 'Working...'
                    : vault.initialized
                      ? 'Unlock vault'
                      : 'Set passphrase'}
                </button>
                {vault.initialized && !confirmReset && (
                  <button
                    type="button"
                    className="btn btn-text btn-sm"
                    onClick={() => setConfirmReset(true)}
                  >
                    Reset local vault
                  </button>
                )}
              </div>

              {confirmReset && (
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <span
                    style={{
                      color: 'var(--color-danger)',
                      fontSize: 'var(--text-sm)',
                    }}
                  >
                    Resetting permanently erases encrypted vault records on this
                    device.
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setConfirmReset(false);
                      void vault.onResetVault();
                    }}
                  >
                    Confirm reset
                  </button>
                  <button
                    type="button"
                    className="btn btn-text btn-sm"
                    onClick={() => setConfirmReset(false)}
                  >
                    Cancel
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={vault.busy || Boolean(vault.integrityFailed)}
                  onClick={() => void vault.onSealChain()}
                >
                  Seal chain
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={
                    vault.busy || Boolean(vault.integrityFailed) || !latestEntry
                  }
                  onClick={() => void vault.onRetryTimestamp()}
                >
                  Retry timestamp
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={
                    vault.busy || Boolean(vault.integrityFailed) || !latestEntry
                  }
                  onClick={() => setShowExportBox((prev) => !prev)}
                >
                  Export encrypted pack
                </button>
                <label
                  className="btn btn-quiet btn-sm"
                  style={{
                    cursor: vault.integrityFailed ? 'not-allowed' : 'pointer',
                    opacity: vault.integrityFailed ? 0.5 : 1,
                  }}
                >
                  Attach media file
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    disabled={vault.busy || Boolean(vault.integrityFailed)}
                    onChange={(e) => void handleMediaChange(e)}
                  />
                </label>
                <a
                  href="/sample-test-image.png"
                  download="sample-test-image.png"
                  style={{ fontSize: 'var(--text-sm)' }}
                >
                  Download test image
                </a>
                {vault.integrityFailed && !confirmReset && (
                  <button
                    type="button"
                    className="btn btn-text btn-sm"
                    onClick={() => setConfirmReset(true)}
                  >
                    Reset local vault
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-text btn-sm"
                  onClick={vault.onLockVault}
                >
                  Lock vault
                </button>
              </div>

              {confirmReset && vault.integrityFailed && (
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <span
                    style={{
                      color: 'var(--color-danger)',
                      fontSize: 'var(--text-sm)',
                    }}
                  >
                    Resetting permanently erases encrypted vault records on this
                    device.
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setConfirmReset(false);
                      void vault.onResetVault();
                    }}
                  >
                    Confirm reset
                  </button>
                  <button
                    type="button"
                    className="btn btn-text btn-sm"
                    onClick={() => setConfirmReset(false)}
                  >
                    Cancel
                  </button>
                </div>
              )}

              {showExportBox && (
                <div className="mt-4">
                  <p
                    className="mb-3"
                    role="note"
                    style={{
                      color: 'var(--color-warning)',
                      fontSize: 'var(--text-sm)',
                    }}
                  >
                    Warning: unmasked originals of private details (such as
                    Aadhaar, PAN, bank/IFSC, card, UPI, OTP, phone, or address)
                    are kept inside encrypted evidence and encrypted export
                    files. Anyone with the export passphrase can read them.
                  </p>
                  <div className="flex flex-wrap items-end gap-3">
                  <div className="filter-field" style={{ flex: '1 1 220px', maxWidth: '340px' }}>
                    <label htmlFor="export-passphrase" className="filter-label">
                      Separate export passphrase
                    </label>
                    <input
                      id="export-passphrase"
                      type="password"
                      className="field-input"
                      value={exportPassphrase}
                      onChange={(e) => setExportPassphrase(e.target.value)}
                      autoComplete="off"
                      placeholder="At least 12 characters"
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={
                      exportPassphrase.length < 12 ||
                      vault.busy ||
                      Boolean(vault.integrityFailed)
                    }
                    onClick={() => void handleExportSubmit()}
                  >
                    Download encrypted pack
                  </button>
                  </div>
                </div>
              )}

              {vault.signerFingerprint && (
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <span
                    className="tabular-nums"
                    style={{ fontSize: 'var(--text-sm)', color: 'var(--muted)' }}
                  >
                    Your signer fingerprint:{' '}
                    <strong style={{ color: 'var(--text)' }}>
                      {vault.signerFingerprint}
                    </strong>
                  </span>
                  <button
                    type="button"
                    className="btn btn-text btn-sm"
                    onClick={() => void handleCopyFingerprint()}
                  >
                    {copiedFp ? 'Copied' : 'Copy fingerprint'}
                  </button>
                </div>
              )}

              {vault.verification && (
                <p
                  className="mt-3"
                  style={{
                    fontSize: 'var(--text-sm)',
                    color: vault.verification.valid
                      ? 'var(--color-success)'
                      : 'var(--color-danger)',
                    fontWeight: 700,
                  }}
                >
                  {vault.verification.valid
                    ? `Append-only chain valid (${vault.verification.recordCount} sealed entries).`
                    : `Chain broken at ${vault.verification.firstBrokenRecordId ?? 'unknown record'}: ${vault.verification.reason}`}
                </p>
              )}

              <p
                className="mt-2"
                style={{ fontSize: 'var(--text-sm)', color: 'var(--muted)' }}
              >
                {vault.receiptStatus === 'timestamped'
                  ? `Server timestamped at ${vault.receiptServerTime}.`
                  : `Timestamp status: Not yet timestamped. ${REMOVAL_WARNING_TEXT}`}
              </p>
              {vault.receiptError && (
                <p
                  className="mt-1"
                  style={{ fontSize: 'var(--text-sm)', color: 'var(--muted)' }}
                >
                  {vault.receiptError}
                </p>
              )}
            </>
          )}

          {vault.statusMessage && (
            <p
              className="mt-3"
              role="status"
              style={{ fontSize: 'var(--text-sm)', color: 'var(--text)' }}
            >
              {vault.statusMessage}
            </p>
          )}

          {vault.errorMessage && (
            <p
              className="mt-3"
              role="alert"
              style={{ fontSize: 'var(--text-sm)', color: 'var(--color-danger)' }}
            >
              {vault.errorMessage}
            </p>
          )}
        </div>
      )}

      {vault && vault.unlocked && (
        <EvidenceChainView
          sealedEntries={vault.sealedEntries}
          verification={vault.verification}
          receiptStatus={vault.receiptStatus}
          receiptServerTime={vault.receiptServerTime}
          signerFingerprint={vault.signerFingerprint}
          heldMessageIds={heldMessageIds}
          heldMediaIds={heldMediaIds}
          onSelectEntry={(block) => {
            const match = filteredRecords.find(
              (rec) => rec.sourceId === block.targetId
            );
            if (match) {
              setSelectedRecordId(match.id);
            }
          }}
        />
      )}

      {loadState === 'loading' && (
        <VyraLoader
          variant="inline"
          label="Reading evidence record metadata."
          lines={['80%', '60%']}
        />
      )}

      {loadState === 'error' && (
        <div className="state-panel state-panel-error mt-6" role="alert">
          <h3 className="mb-2">Could not open the evidence log</h3>
          <p className="mb-4">
            {errorMessage ??
              'Reading the evidence table failed. No records were modified or deleted.'}
          </p>
          {onRetry && (
            <button type="button" className="btn" onClick={onRetry}>
              Try again
            </button>
          )}
        </div>
      )}

      {loadState === 'ready' && (
        <>
          <div className="evidence-toolbar">
            <div
              className="timeline-view-tabs"
              role="group"
              aria-label="Filter record type"
            >
              {(['all', 'message', 'media'] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  className="view-tab"
                  aria-pressed={typeFilter === kind}
                  onClick={() => setTypeFilter(kind)}
                >
                  {kind === 'all'
                    ? 'All records'
                    : kind === 'message'
                      ? 'Messages'
                      : 'Media'}
                </button>
              ))}
            </div>

            <span className="evidence-count">
              {filteredRecords.length}{' '}
              {filteredRecords.length === 1 ? 'record' : 'records'}
            </span>
          </div>

          <p className="evidence-status-line">
            {latestEntry
              ? `Latest chain entries sealed locally (${vault?.sealedEntries.length ?? 0} append-only entries).`
              : 'Hashes, chain links, and timestamp receipts stay empty until you seal the vault.'}
          </p>

          {filteredRecords.length === 0 ? (
            <div className="state-panel mt-6">
              <h3 className="mb-2">No evidence records here</h3>
              <p className="mb-3" style={{ color: 'var(--color-muted)' }}>
                {typeFilter === 'all'
                  ? 'Save messages from the inbox to start listing records in the case.'
                  : 'No records match the selected type filter.'}
              </p>
              {typeFilter !== 'all' && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setTypeFilter('all')}
                >
                  Show all records
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Desktop single-rule archival table */}
              <div className="evidence-table-desktop">
                <table className="evidence-table">
                  <thead>
                    <tr>
                      <th scope="col">Record</th>
                      <th scope="col">Type</th>
                      <th scope="col">Source</th>
                      <th scope="col">Claimed time</th>
                      <th scope="col">Imported time</th>
                      <th scope="col">Fingerprint</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRecords.map((record) => {
                      const isSelected = selectedRecord?.id === record.id;
                      const sealed = sealedByTarget.get(record.sourceId);
                      const displayHash = sealed?.recordHash ?? record.recordHash;
                      return (
                        <tr
                          key={record.id}
                          className={isSelected ? 'evidence-row-selected' : undefined}
                        >
                          <td>
                            <button
                              type="button"
                              className="evidence-row-btn"
                              aria-expanded={isSelected}
                              onClick={() =>
                                setSelectedRecordId(isSelected ? null : record.id)
                              }
                            >
                              {sealed?.id ?? record.id}
                            </button>
                          </td>
                          <td>
                            {record.sourceType === 'message' ? 'Message' : 'Media'}
                          </td>
                          <td>
                            <div>{describeSource(record)}</div>
                            <div
                              className="thread-subline"
                              style={{ fontSize: '12px' }}
                            >
                              {formatProvenanceLabel(record)}
                            </div>
                          </td>
                          <td className="tabular-nums">
                            {formatFullTime(record.claimedAt)}
                          </td>
                          <td className="tabular-nums">
                            {formatFullTime(record.importedAt)}
                          </td>
                          <td className="tabular-nums" style={{ color: 'var(--muted)' }}>
                            {shortHash(displayHash)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile stacked provenance list (no horizontal scroll at 360px) */}
              <ul className="evidence-mobile-list" aria-label="Evidence records">
                {filteredRecords.map((record) => {
                  const isSelected = selectedRecord?.id === record.id;
                  const sealed = sealedByTarget.get(record.sourceId);
                  return (
                    <li
                      key={record.id}
                      className={`evidence-mobile-item ${
                        isSelected ? 'evidence-row-selected' : ''
                      }`}
                    >
                      <button
                        type="button"
                        className="evidence-mobile-btn"
                        aria-expanded={isSelected}
                        onClick={() =>
                          setSelectedRecordId(isSelected ? null : record.id)
                        }
                      >
                        <div className="evidence-mobile-top">
                          <span className="evidence-mobile-id">
                            {sealed?.id ?? record.id}
                          </span>
                          <span className="evidence-mobile-type">
                            {record.sourceType === 'message' ? 'Message' : 'Media'}
                          </span>
                        </div>
                        <div className="evidence-mobile-source">
                          {describeSource(record)}
                        </div>
                        <div className="evidence-mobile-time">
                          Provenance: {formatProvenanceLabel(record)}
                        </div>
                        <div className="evidence-mobile-time">
                          Claimed: {formatFullTime(record.claimedAt)}
                        </div>
                        <div className="evidence-mobile-time">
                          Imported: {formatFullTime(record.importedAt)}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}

          {selectedRecord && (
            <div
              className="evidence-drawer"
              aria-label={`Details for ${selectedSealed?.id ?? selectedRecord.id}`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3>Record {selectedSealed?.id ?? selectedRecord.id}</h3>
                <button
                  type="button"
                  className="btn btn-text btn-sm"
                  onClick={() => setSelectedRecordId(null)}
                >
                  Close details
                </button>
              </div>

              <dl className="evidence-dl">
                <div>
                  <dt>Source</dt>
                  <dd>{describeSource(selectedRecord)}</dd>
                </div>
                <div>
                  <dt>Provenance</dt>
                  <dd>{formatProvenanceLabel(selectedRecord)}</dd>
                </div>
                {selectedRecord.sourceType === 'message' && (() => {
                  const msg = messageById.get(selectedRecord.sourceId);
                  if (!msg) {
                    return null;
                  }
                  const detection = detectionResults?.get(msg.id);
                  const isHeld = detection?.action === 'hold';
                  const isReleased = releasedMessageIds?.has(msg.id) ?? false;
                  return (
                    <div>
                      <dt>Message text</dt>
                      <dd>
                        {isHeld && !isReleased && detection ? (
                          <ProtectedMessageGate
                            detection={detection}
                            onConfirmRelease={() =>
                              onToggleReleaseMessage?.(msg.id)
                            }
                          />
                        ) : (
                          <>
                            {detection && isHeld && isReleased && (
                              <div className="mb-2">
                                <span
                                  className="message-meta-inline"
                                  style={{ color: 'var(--color-danger)' }}
                                >
                                  Rule-based: Hold (released by you) ·{' '}
                                  {CATEGORY_LABELS[detection.category]} (
                                  {formatInferenceMs(detection.inferenceMs)})
                                </span>{' '}
                                {onToggleReleaseMessage && (
                                  <button
                                    type="button"
                                    className="btn btn-quiet btn-sm"
                                    onClick={() =>
                                      onToggleReleaseMessage(msg.id)
                                    }
                                  >
                                    Hide again
                                  </button>
                                )}
                              </div>
                            )}
                            <MaskedMessageText
                              text={msg.text}
                              resetEpoch={maskResetEpoch}
                              onRevealChange={onDetailRevealChange}
                            />
                          </>
                        )}
                      </dd>
                    </div>
                  );
                })()}
                <div>
                  <dt>Record reference</dt>
                  <dd>{selectedRecord.sourceId}</dd>
                </div>
                <div>
                  <dt>Claimed time (from source)</dt>
                  <dd className="tabular-nums">{selectedRecord.claimedAt}</dd>
                </div>
                <div>
                  <dt>Imported time (on device)</dt>
                  <dd className="tabular-nums">{selectedRecord.importedAt}</dd>
                </div>
                <div>
                  <dt>Record fingerprint</dt>
                  <dd
                    className="tabular-nums"
                    style={{ color: 'var(--color-muted)' }}
                  >
                    {selectedSealed?.recordHash ??
                      selectedRecord.recordHash ??
                      'Not hashed yet'}
                  </dd>
                </div>
                <div>
                  <dt>Previous record link</dt>
                  <dd
                    className="tabular-nums"
                    style={{ color: 'var(--color-muted)' }}
                  >
                    {selectedSealed?.previousHash ??
                      selectedRecord.previousHash ??
                      'Not linked yet'}
                  </dd>
                </div>
                <div>
                  <dt>Attached file fingerprint</dt>
                  <dd
                    className="tabular-nums"
                    style={{ color: 'var(--color-muted)' }}
                  >
                    {Object.keys(selectedSealed?.mediaHashes ?? selectedRecord.mediaHashes)
                      .length === 0
                      ? 'None attached'
                      : Object.values(
                            selectedSealed?.mediaHashes ?? selectedRecord.mediaHashes
                          ).every((v) => v === null)
                        ? 'No file fingerprint yet'
                        : Object.entries(
                            selectedSealed?.mediaHashes ?? selectedRecord.mediaHashes
                          )
                            .map(([id, hash]) => {
                              const displayKey =
                                isHeldMediaRecord(selectedRecord) ||
                                isHeldRecord(selectedRecord)
                                  ? 'Held image (Protected View)'
                                  : id;
                              return `${displayKey}: ${hash ?? 'unhashed placeholder'}`;
                            })
                            .join(', ')}
                  </dd>
                </div>
                {selectedRecord.sourceType === 'media' && (() => {
                  const mediaId = selectedRecord.sourceId;
                  const pHashInfo = vault?.perceptualHashes?.[mediaId];
                  const reuseList = vault?.imageReuseMatches?.[mediaId] ?? [];
                  if (!pHashInfo && reuseList.length === 0) {
                    return null;
                  }
                  return (
                    <div>
                      <dt>Perceptual fingerprint &amp; possible reuse</dt>
                      <dd style={{ color: 'var(--color-muted)' }}>
                        {pHashInfo?.hash ? (
                          <p className="tabular-nums" style={{ margin: 0 }}>
                            dHash: {pHashInfo.hash}
                          </p>
                        ) : pHashInfo?.error ? (
                          <p className="media-placeholder-meta" style={{ margin: 0 }}>
                            {pHashInfo.error}
                          </p>
                        ) : (
                          <p className="media-placeholder-meta" style={{ margin: 0 }}>
                            No perceptual fingerprint yet
                          </p>
                        )}
                        {reuseList.length > 0 && (
                          <div
                            className="media-placeholder mt-2"
                            role="region"
                            aria-label="Possible image reuse matches"
                          >
                            <p className="media-placeholder-title">
                              Possible image reuse ({reuseList.length}{' '}
                              {reuseList.length === 1 ? 'match' : 'matches'})
                            </p>
                            <ul className="case-plain-list mt-1">
                              {reuseList.map((match) => (
                                <li
                                  key={`${mediaId}-${match.otherMediaId}`}
                                  className="media-placeholder-meta"
                                >
                                  <strong>
                                    {match.matchKind === 'exact_bytes'
                                      ? 'Exact duplicate'
                                      : match.matchKind === 'identical_perceptual'
                                        ? 'Likely image reuse'
                                        : 'Similar image'}
                                  </strong>{' '}
                                  ({match.matchLabel}) — {match.detail}
                                  {match.otherIncidentTitle && (
                                    <span>
                                      {' '}
                                      Case:{' '}
                                      {match.sameCase
                                        ? 'same case'
                                        : match.otherIncidentTitle}
                                      .
                                    </span>
                                  )}{' '}
                                  Source:{' '}
                                  {formatProvenanceLevel(match.otherProvenanceLevel)}.
                                </li>
                              ))}
                            </ul>
                            <p className="media-placeholder-meta mt-1">
                              {IMAGE_REUSE_NON_PROOF_NOTE}
                            </p>
                          </div>
                        )}
                      </dd>
                    </div>
                  );
                })()}
                {selectedRecord.sourceType === 'media' && (() => {
                  const mediaId = selectedRecord.sourceId;
                  const check = vault?.manipulationChecks?.[mediaId];
                  if (!check) {
                    return null;
                  }
                  return (
                    <div>
                      <dt>Manipulation analysis (on-device heuristics)</dt>
                      <dd style={{ color: 'var(--color-muted)' }}>
                        <div
                          className="media-placeholder"
                          role="region"
                          aria-label="Manipulation analysis findings"
                        >
                          <p className="media-placeholder-title">
                            {MANIPULATION_VERDICT_LABELS[check.verdict]}
                          </p>
                          <p className="media-placeholder-meta mt-1">
                            {check.summary}
                          </p>
                          {check.signals.length > 0 && (
                            <ul className="case-plain-list mt-1">
                              {check.signals.map((sig) => (
                                <li
                                  key={`${mediaId}-${sig}`}
                                  className="media-placeholder-meta"
                                >
                                  {FORENSIC_SIGNAL_LABELS[sig]}
                                </li>
                              ))}
                            </ul>
                          )}
                          <p className="media-placeholder-meta mt-1">
                            Method:{' '}
                            {check.method === 'metadata_and_pixel_heuristics'
                              ? 'Container metadata + block pixel consistency'
                              : check.method === 'metadata_only_heuristics'
                                ? 'Container metadata only (pixel check unavailable)'
                                : 'Not run'}
                            {check.pixelStats
                              ? ` · Blocks: ${check.pixelStats.blockCount} · Energy ratio: ${check.pixelStats.varianceRatio}`
                              : ''}
                          </p>
                          <p className="media-placeholder-meta mt-1">
                            {check.limitations}
                          </p>
                        </div>
                      </dd>
                    </div>
                  );
                })()}
                {selectedRecord.sourceType === 'media' && (() => {
                  const mediaId = selectedRecord.sourceId;
                  const hashes = selectedSealed?.mediaHashes ?? selectedRecord.mediaHashes;
                  const expectedSha256 =
                    Object.values(hashes).find((v): v is string => typeof v === 'string' && v.length > 0) ?? null;
                  const hasEncrypted =
                    Boolean(vault?.unlocked) &&
                    Boolean(vault?.availableEncryptedMediaIds?.has(mediaId));
                  const preview = vault?.storedMediaPreviews?.[mediaId];
                  const integrityFailed =
                    preview?.status === 'error' && Boolean(preview.integrityFailed);
                  const isReady = preview?.status === 'ready' && Boolean(preview.dataUrl);

                  return (
                    <div>
                      <dt>Stored image copy</dt>
                      <dd style={{ color: 'var(--color-muted)' }}>
                        {!vault?.unlocked ? (
                          <span>Unlock the vault to check or decrypt stored image bytes.</span>
                        ) : integrityFailed ? (
                          <div className="media-placeholder mt-1" role="alert">
                            <p className="media-placeholder-title">
                              Image integrity verification failed
                            </p>
                            <p className="media-placeholder-meta">
                              {preview?.error ??
                                'Stored image bytes could not be decrypted or did not match the SHA-256 fingerprint.'}
                            </p>
                          </div>
                        ) : !hasEncrypted ? (
                          <span>Fingerprint only / original image unavailable</span>
                        ) : (
                          <div className="mt-1">
                            <p className="media-placeholder-meta mb-2">
                              Encrypted image available locally
                            </p>
                            {preview?.status === 'error' && preview.error && (
                              <p
                                className="media-placeholder-meta mb-2"
                                role="alert"
                                style={{ color: 'var(--color-danger)' }}
                              >
                                {preview.error}
                              </p>
                            )}
                            {!isReady ? (
                              <button
                                type="button"
                                className="btn btn-quiet btn-sm"
                                disabled={preview?.status === 'loading' || !vault?.onOpenStoredMedia}
                                onClick={() =>
                                  void vault?.onOpenStoredMedia?.(mediaId, expectedSha256)
                                }
                              >
                                {preview?.status === 'loading'
                                  ? 'Decrypting & verifying...'
                                  : 'Decrypt & view image'}
                              </button>
                            ) : (
                              <div>
                                <img
                                  src={preview?.dataUrl}
                                  alt={
                                    isHeldMediaRecord(selectedRecord)
                                      ? 'Verified decrypted preview of held image (Protected View)'
                                      : `Verified decrypted preview of ${mediaId}`
                                  }
                                  style={{
                                    maxWidth: '100%',
                                    maxHeight: '320px',
                                    borderRadius: '8px',
                                    border: '1px solid var(--line)',
                                    display: 'block',
                                    background: 'var(--surface)',
                                  }}
                                />
                                <p className="media-placeholder-meta mt-2">
                                  Decrypted locally, SHA-256 fingerprint verified, and re-encoded for preview.
                                </p>
                                <button
                                  type="button"
                                  className="btn btn-quiet btn-sm mt-2"
                                  onClick={() => vault?.onCoverStoredMedia?.(mediaId)}
                                >
                                  Cover image
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </dd>
                    </div>
                  );
                })()}
                <div>
                  <dt>Verification and timestamp receipt</dt>
                  <dd style={{ color: 'var(--color-muted)' }}>
                    {vault?.verification
                      ? vault.verification.valid
                        ? 'Chain valid'
                        : 'Chain broken'
                      : selectedRecord.verificationState ?? 'Not verified yet'}{' '}
                    · Receipt:{' '}
                    {vault?.receiptStatus === 'timestamped'
                      ? `Timestamped (${vault.receiptServerTime})`
                      : 'Not yet timestamped'}
                  </dd>
                </div>
              </dl>
            </div>
          )}
        </>
      )}
    </section>
  );
}
