import { lazy, Suspense, useCallback, useMemo, useState } from 'react';
import {
  buildEvidenceChainModel,
  type EvidenceChainBlock,
} from '../crypto/chainModel';
import type {
  ChainVerificationResult,
  SealedEvidenceEntry,
} from '../crypto/chain-types';
import { formatFullTime } from '../utils/format';

const EvidenceChain3D = lazy(() => import('../screens/EvidenceChain3D'));

export interface EvidenceChainViewProps {
  sealedEntries: readonly SealedEvidenceEntry[];
  verification: ChainVerificationResult | null;
  receiptStatus: 'timestamped' | 'not_timestamped' | null;
  receiptServerTime: string | null;
  signerFingerprint: string | null;
  heldMessageIds?: ReadonlySet<string>;
  heldMediaIds?: ReadonlySet<string>;
  onSelectEntry?: (block: EvidenceChainBlock) => void;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isNarrowPhone(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) {
    return false;
  }
  return window.matchMedia('(max-width: 700px)').matches;
}

/**
 * Displays the real append-only Evidence Vault hash chain as either the
 * approved 3D sequential-block scene or an accessible 2D list alternative.
 * Never fabricates entries or verification status; masks held targets.
 */
export function EvidenceChainView({
  sealedEntries,
  verification,
  receiptStatus,
  receiptServerTime,
  signerFingerprint,
  heldMessageIds,
  heldMediaIds,
  onSelectEntry,
}: EvidenceChainViewProps) {
  const reducedMotion = useMemo(() => prefersReducedMotion(), []);
  const [viewMode, setViewMode] = useState<'3d' | '2d'>(() =>
    isNarrowPhone() ? '2d' : '3d'
  );
  const [webglFailed, setWebglFailed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const model = useMemo(
    () =>
      buildEvidenceChainModel({
        sealedEntries,
        verification,
        heldMessageIds,
        heldMediaIds,
      }),
    [sealedEntries, verification, heldMessageIds, heldMediaIds]
  );

  const selectedBlock = useMemo(
    () => model.blocks.find((b) => b.id === selectedId) ?? null,
    [model.blocks, selectedId]
  );

  const handleWebGLUnavailable = useCallback(() => {
    setWebglFailed(true);
    setViewMode('2d');
  }, []);

  const handleSelect = useCallback(
    (id: string) => {
      setSelectedId(id);
      const found = model.blocks.find((b) => b.id === id);
      if (found) {
        onSelectEntry?.(found);
      }
    },
    [model.blocks, onSelectEntry]
  );

  if (model.totalCount === 0) {
    return (
      <section className="state-panel mt-4" aria-label="Evidence chain view">
        <h3 className="mb-1">Evidence chain visualisation</h3>
        <p className="media-placeholder-meta" style={{ margin: 0 }}>
          No sealed records yet. Use &ldquo;Seal chain&rdquo; above to create
          the first append-only block.
        </p>
      </section>
    );
  }

  return (
    <section className="state-panel mt-4" aria-label="Evidence chain view">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h3 style={{ margin: 0 }}>Evidence chain visualisation</h3>
          <p className="media-placeholder-meta" style={{ margin: '2px 0 0' }}>
            {model.totalCount} sealed{' '}
            {model.totalCount === 1 ? 'block' : 'blocks'} ·{' '}
            {model.chainValid === true
              ? 'All links verified'
              : model.chainValid === false
                ? `Broken at ${model.brokenAtId ?? 'unknown record'}`
                : 'Not verified yet'}{' '}
            · Signer:{' '}
            {signerFingerprint
              ? `${signerFingerprint.slice(0, 12)}…`
              : 'Unavailable'}
          </p>
        </div>
        {!webglFailed && (
          <div className="flex gap-2" role="group" aria-label="Chain view mode">
            <button
              type="button"
              className={
                viewMode === '3d' ? 'btn btn-primary btn-sm' : 'btn btn-quiet btn-sm'
              }
              aria-pressed={viewMode === '3d'}
              onClick={() => setViewMode('3d')}
            >
              3D chain
            </button>
            <button
              type="button"
              className={
                viewMode === '2d' ? 'btn btn-primary btn-sm' : 'btn btn-quiet btn-sm'
              }
              aria-pressed={viewMode === '2d'}
              onClick={() => setViewMode('2d')}
            >
              2D chain
            </button>
          </div>
        )}
      </div>

      {webglFailed && (
        <p className="media-placeholder-meta mb-2" role="note">
          3D view is unavailable on this device or browser. Showing the
          accessible 2D chain with the same records.
        </p>
      )}

      {viewMode === '3d' && !webglFailed && (
        <div className="mb-3">
          <Suspense
            fallback={
              <div className="media-placeholder">Loading 3D chain view…</div>
            }
          >
            <EvidenceChain3D
              model={model}
              selectedId={selectedId}
              onSelect={handleSelect}
              onWebGLUnavailable={handleWebGLUnavailable}
              reducedMotion={reducedMotion}
            />
          </Suspense>
        </div>
      )}

      {/* Accessible 2D sequential chain alternative (always rendered in 2D mode, keyboard-selectable in both) */}
      <ol
        className="case-plain-list"
        aria-label="Sequential evidence chain blocks"
        style={{
          display: 'grid',
          gap: '8px',
          listStyle: 'none',
          padding: 0,
          margin: 0,
        }}
      >
        {model.blocks.map((block, idx) => {
          const isSelected = block.id === selectedId;
          return (
            <li
              key={block.id}
              style={{
                borderLeft: `3px solid ${
                  block.status === 'broken'
                    ? 'var(--color-danger)'
                    : block.status === 'after_break'
                      ? 'var(--color-warning)'
                      : block.status === 'verified'
                        ? 'var(--color-success)'
                        : 'var(--line)'
                }`,
                paddingLeft: '10px',
              }}
            >
              {idx > 0 && (
                <div
                  className="media-placeholder-meta"
                  style={{
                    fontSize: '12px',
                    marginBottom: '2px',
                    color: block.linkedToPrevious
                      ? 'var(--muted)'
                      : 'var(--color-danger)',
                  }}
                >
                  {block.linkedToPrevious
                    ? '↓ Linked to previous hash'
                    : block.status === 'broken'
                      ? '× Link broken before this record'
                      : '· Disconnected after earlier break'}
                </div>
              )}
              <button
                type="button"
                className={
                  isSelected ? 'btn btn-primary btn-sm' : 'btn btn-quiet btn-sm'
                }
                aria-pressed={isSelected}
                onClick={() => handleSelect(block.id)}
              >
                #{block.sequenceIndex + 1} {block.id} · {block.typeLabel} ·{' '}
                {block.statusLabel}
              </button>
              <div className="thread-subline" style={{ fontSize: '12px' }}>
                {block.displayTarget} · Hash: {block.shortRecordHash}
              </div>
            </li>
          );
        })}
      </ol>

      {selectedBlock && (
        <div
          className="media-placeholder mt-3"
          role="region"
          aria-label="Selected chain block details"
        >
          <p className="media-placeholder-title">
            Block #{selectedBlock.sequenceIndex + 1} — {selectedBlock.id} (
            {selectedBlock.statusLabel})
          </p>
          <p className="media-placeholder-meta mt-1">
            Type: {selectedBlock.typeLabel} · Target:{' '}
            {selectedBlock.displayTarget}
            {selectedBlock.mediaHashCount > 0
              ? ` · Media hashes: ${selectedBlock.mediaHashCount}`
              : ''}
          </p>
          {selectedBlock.status === 'broken' && model.brokenReason && (
            <p
              className="media-placeholder-meta mt-1"
              role="alert"
              style={{ color: 'var(--color-danger)' }}
            >
              Verification error: {model.brokenReason}
            </p>
          )}
          <p className="media-placeholder-meta mt-1 tabular-nums">
            Claimed:{' '}
            {selectedBlock.claimedAt
              ? formatFullTime(selectedBlock.claimedAt)
              : 'Not applicable'}{' '}
            · Imported: {formatFullTime(selectedBlock.importedAt)}
          </p>
          <p className="media-placeholder-meta mt-1 tabular-nums">
            Previous hash: {selectedBlock.shortPreviousHash} · Record hash:{' '}
            {selectedBlock.shortRecordHash}
          </p>
          <p className="media-placeholder-meta mt-1">
            Receipt:{' '}
            {receiptStatus === 'timestamped'
              ? `Timestamped (${receiptServerTime})`
              : 'Not yet timestamped'}
          </p>
        </div>
      )}
    </section>
  );
}
