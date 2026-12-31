import { useMemo, useState, type ChangeEvent } from 'react';
import type {
  Account,
  EvidenceRecord,
  MediaItem,
  Message,
} from '../types/domain';
import {
  REMOVAL_WARNING_TEXT,
  type ChainVerificationResult,
  type SealedEvidenceEntry,
} from '../crypto/chain-types';
import { formatFullTime } from '../utils/format';
import { VyraLoader } from '../components/VyraLoader';
import { MaskedMessageText } from '../components/MaskedMessageText';
import { ProtectedMessageGate } from '../components/ProtectedMessageGate';
import {
  CATEGORY_LABELS,
  formatInferenceMs,
  type MessageDetectionResult,
} from '../detection/types';
import type { ScreenLoadState } from './InboxScreen';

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
}

function shortHash(hash: string | null): string {
  if (!hash) {
    return 'Not hashed yet';
  }
  return `${hash.slice(0, 10)}...${hash.slice(-6)}`;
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
}: EvidenceScreenProps) {
  const [typeFilter, setTypeFilter] = useState<'all' | 'message' | 'media'>('all');
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
  const [vaultPassphrase, setVaultPassphrase] = useState('');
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
      map.set(entry.targetId, entry);
    }
    return map;
  }, [vault]);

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

  function isHeldRecord(record: EvidenceRecord): boolean {
    if (record.sourceType !== 'message') {
      return false;
    }
    return (
      detectionResults?.get(record.sourceId)?.action === 'hold' &&
      !releasedMessageIds?.has(record.sourceId)
    );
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
    const item = mediaById.get(record.sourceId);
    return item ? item.fileName : record.sourceId;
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
            record. Keep your vault encrypted locally and export signed packs to
            verify later.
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
                          <td>{describeSource(record)}</td>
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
                            .map(([id, hash]) => `${id}: ${hash ?? 'unhashed placeholder'}`)
                            .join(', ')}
                  </dd>
                </div>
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
