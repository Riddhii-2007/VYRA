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
      return `${msg.id} · ${acc?.handle ?? msg.accountId}`;
    }
    const item = mediaById.get(record.sourceId);
    return item ? `${item.id} · ${item.fileName}` : record.sourceId;
  }

  return (
    <section aria-labelledby="evidence-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h1 id="evidence-heading">Evidence log</h1>
          <p className="mt-2" style={{ color: 'var(--color-muted)' }}>
            Claimed message times are kept separate from when VYRA imported each
            record. Hash and verification fields stay empty until Stage 2.
          </p>
        </div>
        <span className="status-label">Hashes not computed yet</span>
      </div>

      {loadState === 'loading' && (
        <div className="state-panel mt-6" role="status" aria-live="polite">
          <p className="mb-4">Reading evidence record metadata...</p>
          <div className="loading-line" style={{ width: '80%' }} />
          <div className="loading-line" style={{ width: '60%' }} />
        </div>
      )}

      {loadState === 'error' && (
        <div className="state-panel state-panel-error mt-6" role="alert">
          <h2 className="mb-2" style={{ fontSize: 'var(--text-lg)' }}>
            Could not open the evidence log
          </h2>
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
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter record type">
              {(['all', 'message', 'media'] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  className={
                    typeFilter === kind ? 'btn btn-primary btn-sm' : 'btn btn-quiet btn-sm'
                  }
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

            <span
              className="tabular-nums"
              style={{ fontSize: 'var(--text-sm)', color: 'var(--color-muted)' }}
            >
              {filteredRecords.length}{' '}
              {filteredRecords.length === 1 ? 'record' : 'records'}
            </span>
          </div>

          {filteredRecords.length === 0 ? (
            <div className="state-panel mt-6">
              <h2 className="mb-2" style={{ fontSize: 'var(--text-lg)' }}>
                No evidence records here
              </h2>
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
            <div className="evidence-table-wrap">
              <table className="evidence-table">
                <thead>
                  <tr>
                    <th scope="col">Record</th>
                    <th scope="col">Type</th>
                    <th scope="col">Source</th>
                    <th scope="col">Claimed time</th>
                    <th scope="col">Imported time</th>
                    <th scope="col">Record hash</th>
                    <th scope="col">Verification</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRecords.map((record) => {
                    const isSelected = selectedRecord?.id === record.id;
                    return (
                      <tr
                        key={record.id}
                        style={{
                          backgroundColor: isSelected
                            ? 'var(--color-surface)'
                            : undefined,
                        }}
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
                        <td style={{ color: 'var(--color-muted)' }}>
                          {record.recordHash ?? 'Empty'}
                        </td>
                        <td style={{ color: 'var(--color-muted)' }}>
                          {record.verificationState ?? 'Not run'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {selectedRecord && (
            <div
              className="evidence-drawer"
              aria-label={`Details for ${selectedRecord.id}`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 style={{ fontSize: 'var(--text-lg)' }}>
                  Record {selectedRecord.id}
                </h2>
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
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
                  <dt>Incident</dt>
                  <dd>{selectedRecord.incidentId}</dd>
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
                  <dt>Record hash (SHA-256)</dt>
                  <dd style={{ color: 'var(--color-muted)' }}>
                    {selectedRecord.recordHash ?? 'Empty until Stage 2'}
                  </dd>
                </div>
                <div>
                  <dt>Previous hash</dt>
                  <dd style={{ color: 'var(--color-muted)' }}>
                    {selectedRecord.previousHash ?? 'Empty until Stage 2'}
                  </dd>
                </div>
                <div>
                  <dt>Media hashes</dt>
                  <dd style={{ color: 'var(--color-muted)' }}>
                    {Object.keys(selectedRecord.mediaHashes).length === 0
                      ? 'No media attached'
                      : Object.entries(selectedRecord.mediaHashes)
                          .map(([id, hash]) => `${id}: ${hash ?? 'empty'}`)
                          .join(', ')}
                  </dd>
                </div>
                <div>
                  <dt>Verification and timestamp receipt</dt>
                  <dd style={{ color: 'var(--color-muted)' }}>
                    {selectedRecord.verificationState ?? 'Not run'} · Receipt:{' '}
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
