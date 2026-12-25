import { useMemo, useState } from 'react';
import type {
  Account,
  EvidenceRecord,
  MediaItem,
  Message,
} from '../types/domain';
import { formatFullTime } from '../utils/format';
import type { ScreenLoadState } from './InboxScreen';

interface EvidenceScreenProps {
  records: EvidenceRecord[];
  accounts: Account[];
  messages: Message[];
  media: MediaItem[];
  loadState?: ScreenLoadState;
  errorMessage?: string;
  onRetry?: () => void;
}

export function EvidenceScreen({
  records,
  accounts,
  messages,
  media,
  loadState = 'ready',
  errorMessage,
  onRetry,
}: EvidenceScreenProps) {
  const [typeFilter, setTypeFilter] = useState<'all' | 'message' | 'media'>('all');
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);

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

  function describeSource(record: EvidenceRecord): string {
    if (record.sourceType === 'message') {
      const msg = messageById.get(record.sourceId);
      if (!msg) {
        return record.sourceId;
      }
      const acc = accountById.get(msg.accountId);
      return acc ? `${acc.displayName} (${acc.handle})` : msg.accountId;
    }
    const item = mediaById.get(record.sourceId);
    return item ? item.fileName : record.sourceId;
  }

  return (
    <section aria-labelledby="evidence-heading">
      <div className="screen-header">
        <div>
          <h1 id="evidence-heading">Evidence log</h1>
          <p className="screen-subtitle">
            Claimed message times stay separate from when VYRA imported each
            record. File fingerprints and verification checks are not active yet.
          </p>
        </div>
        <span className="sim-note">Simulated environment</span>
      </div>

      {loadState === 'loading' && (
        <div className="state-panel mt-6" role="status" aria-live="polite">
          <p className="mb-4">Reading evidence record metadata.</p>
          <div className="loading-line" style={{ width: '80%' }} />
          <div className="loading-line" style={{ width: '60%' }} />
        </div>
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
            Hashes, chain links, and timestamp receipts stay empty until those
            checks are enabled.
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
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRecords.map((record) => {
                      const isSelected = selectedRecord?.id === record.id;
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
                              {record.id}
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
                          <span className="evidence-mobile-id">{record.id}</span>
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
              aria-label={`Details for ${selectedRecord.id}`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3>Record {selectedRecord.id}</h3>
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
                  <dd style={{ color: 'var(--color-muted)' }}>
                    {selectedRecord.recordHash ?? 'Not hashed yet'}
                  </dd>
                </div>
                <div>
                  <dt>Previous record link</dt>
                  <dd style={{ color: 'var(--color-muted)' }}>
                    {selectedRecord.previousHash ?? 'Not linked yet'}
                  </dd>
                </div>
                <div>
                  <dt>Attached file fingerprint</dt>
                  <dd style={{ color: 'var(--color-muted)' }}>
                    {Object.keys(selectedRecord.mediaHashes).length === 0
                      ? 'None attached'
                      : Object.values(selectedRecord.mediaHashes).every(
                            (v) => v === null
                          )
                        ? 'No file fingerprint yet'
                        : Object.entries(selectedRecord.mediaHashes)
                            .map(([id, hash]) => `${id}: ${hash ?? 'none'}`)
                            .join(', ')}
                  </dd>
                </div>
                <div>
                  <dt>Verification and timestamp receipt</dt>
                  <dd style={{ color: 'var(--color-muted)' }}>
                    {selectedRecord.verificationState ?? 'Not verified yet'} ·
                    Receipt:{' '}
                    {selectedRecord.timestampReceiptState ?? 'Not requested'}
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
