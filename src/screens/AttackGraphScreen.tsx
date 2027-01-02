import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { MaskedMessageText } from '../components/MaskedMessageText';
import type { MessageDetectionResult } from '../detection/types';
import { buildAttackGraphModel } from '../linking/graphModel';
import type { AccountLink } from '../linking/types';
import type { Account, Incident, MediaItem, Message } from '../types/domain';
import { formatFullTime } from '../utils/format';

const AttackGraph3D = lazy(() => import('./AttackGraph3D'));

interface AttackGraphScreenProps {
  incident: Incident;
  accounts: Account[];
  messages: Message[];
  media: MediaItem[];
  accountLinks: AccountLink[];
  detectionResults: Map<string, MessageDetectionResult>;
  releasedMessageIds: Set<string>;
  maskResetEpoch?: number;
  onDetailRevealChange?: (hasRevealed: boolean) => void;
  onBackToCase: () => void;
}

function strengthLabel(strength: 'weak' | 'moderate' | 'strong'): string {
  if (strength === 'strong') return 'Strong lead (solid tube)';
  if (strength === 'moderate') return 'Moderate lead (dashed line)';
  return 'Weak lead (dotted line)';
}

function isNarrowPhone(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) {
    return false;
  }
  return window.matchMedia('(max-width: 700px)').matches;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function AttackGraphScreen({
  incident,
  accounts,
  messages,
  media,
  accountLinks,
  detectionResults,
  releasedMessageIds,
  maskResetEpoch = 0,
  onDetailRevealChange,
  onBackToCase,
}: AttackGraphScreenProps) {
  const reducedMotion = useMemo(() => prefersReducedMotion(), []);
  const [viewMode, setViewMode] = useState<'3d' | 'list'>(() =>
    isNarrowPhone() ? 'list' : '3d'
  );
  const [webglFailed, setWebglFailed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [revealedQuoteKeys, setRevealedQuoteKeys] = useState<Set<string>>(
    () => new Set()
  );
  const [confirmingQuoteKey, setConfirmingQuoteKey] = useState<string | null>(
    null
  );

  const model = useMemo(
    () =>
      buildAttackGraphModel(
        incident,
        accounts,
        messages,
        media,
        accountLinks,
        detectionResults,
        releasedMessageIds
      ),
    [
      incident,
      accounts,
      messages,
      media,
      accountLinks,
      detectionResults,
      releasedMessageIds,
    ]
  );

  const [visibleLeadCount, setVisibleLeadCount] = useState<number>(() =>
    reducedMotion ? model.leadEdges.length : Math.min(1, model.leadEdges.length)
  );
  const [replaySeed, setReplaySeed] = useState(0);

  // Re-hide revealed quotes on Quick hide, auto-lock, or case switch
  useEffect(() => {
    setRevealedQuoteKeys(new Set());
    setConfirmingQuoteKey(null);
  }, [maskResetEpoch]);

  useEffect(() => {
    setSelectedId(null);
    setRevealedQuoteKeys(new Set());
    setConfirmingQuoteKey(null);
  }, [incident.id]);

  // Progressive lead reveal in chronological evidence order; instant under reduced motion
  useEffect(() => {
    if (reducedMotion || model.leadEdges.length === 0) {
      setVisibleLeadCount(model.leadEdges.length);
      return;
    }

    setVisibleLeadCount(0);
    let shown = 0;
    const timer = window.setInterval(() => {
      shown += 1;
      setVisibleLeadCount(shown);
      if (shown >= model.leadEdges.length) {
        window.clearInterval(timer);
      }
    }, 650);

    return () => window.clearInterval(timer);
  }, [model.leadEdges.length, reducedMotion, replaySeed]);

  const handleWebGLUnavailable = useCallback(() => {
    setWebglFailed(true);
    setViewMode('list');
  }, []);

  const selectedLead = useMemo(
    () => model.leadEdges.find((e) => e.id === selectedId) ?? null,
    [model.leadEdges, selectedId]
  );

  const selectedNode = useMemo(
    () => model.nodes.find((n) => n.id === selectedId) ?? null,
    [model.nodes, selectedId]
  );

  const visibleLeads = reducedMotion
    ? model.leadEdges
    : model.leadEdges.slice(0, visibleLeadCount);

  return (
    <section aria-labelledby="attack-graph-heading">
      <div className="screen-header">
        <div>
          <h1 id="attack-graph-heading">Attack graph</h1>
          <p className="screen-subtitle">
            Shows every saved account, message, and image. Leads only, not proof
            that separate accounts belong to the same person or are coordinated.
          </p>
        </div>
        <span className="sim-note">
          {(() => {
            const hasSim = model.nodes.some((n) => n.isSimulated);
            const hasReal = model.nodes.some((n) => !n.isSimulated);
            if (hasSim && hasReal) return 'Mixed (Simulated + real)';
            if (hasReal) return 'Local case data';
            return 'Simulated environment';
          })()}
        </span>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn btn-quiet btn-sm"
          onClick={onBackToCase}
        >
          Back to case
        </button>

        {!webglFailed && (
          <>
            <button
              type="button"
              className={
                viewMode === '3d' ? 'btn btn-primary btn-sm' : 'btn btn-quiet btn-sm'
              }
              aria-pressed={viewMode === '3d'}
              onClick={() => setViewMode('3d')}
            >
              3D graph
            </button>
            <button
              type="button"
              className={
                viewMode === 'list'
                  ? 'btn btn-primary btn-sm'
                  : 'btn btn-quiet btn-sm'
              }
              aria-pressed={viewMode === 'list'}
              onClick={() => setViewMode('list')}
            >
              List view
            </button>
          </>
        )}

        {model.leadEdges.length > 0 && !reducedMotion && (
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            onClick={() => setReplaySeed((s) => s + 1)}
          >
            Replay
          </button>
        )}
      </div>

      {webglFailed && (
        <p className="media-placeholder-meta mt-3" role="note">
          3D view is unavailable on this device or browser. Showing the
          accessible list view with the same information.
        </p>
      )}

      {/* 3D view placed ABOVE the compact legend (lazy-loaded, full width) */}
      {viewMode === '3d' && !webglFailed && (
        <div className="mt-4" style={{ width: '100%', maxWidth: '100%' }}>
          <Suspense
            fallback={
              <div className="state-panel" role="status">
                Loading 3D graph...
              </div>
            }
          >
            <AttackGraph3D
              model={model}
              visibleLeadCount={visibleLeadCount}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onWebGLUnavailable={handleWebGLUnavailable}
              reducedMotion={reducedMotion}
            />
          </Suspense>
        </div>
      )}

      {/* Compact legend explaining node shapes, message colours, structural lines, and lead styles */}
      <div
        className="state-panel mt-3"
        aria-label="Graph legend"
        style={{ padding: '10px 14px', maxWidth: '100%' }}
      >
        <div
          className="flex flex-wrap gap-x-4 gap-y-1"
          style={{ fontSize: '13px', color: 'var(--muted)' }}
        >
          <span>◆ Account (@handle)</span>
          <span style={{ color: 'var(--text)' }}>■ Message</span>
          <span style={{ color: 'var(--color-warning)' }}>
            ■ Held message (Protected View)
          </span>
          <span>⬡ Image (hollow = Simulated)</span>
          <span>── Sent / attached (structural)</span>
          <span>━━ Strong lead (solid tube)</span>
          <span>╌╌ Moderate lead (dashed)</span>
          <span>···· Weak lead (dotted)</span>
          <span>╌╌ ◇ Simulated lead</span>
        </div>
        <p
          className="mt-1"
          style={{ fontSize: '13px', color: 'var(--muted)' }}
        >
          {model.accountCount} accounts · {model.messageCount} messages ·{' '}
          {model.mediaCount} images · {visibleLeads.length}/{model.leadEdges.length}{' '}
          leads · Limit: perceptual hashing runs on real uploaded images inside
          Evidence; demo placeholders remain unhashed.
        </p>
      </div>

      {/* Keyboard-accessible lead selector / List view */}
      <div className="state-panel mt-4" aria-label="Leads list">
        <h2 className="mb-2">
          {viewMode === 'list' ? 'Leads (List view)' : 'Select a lead'}
        </h2>
        <p className="media-placeholder-meta mb-3">
          Leads only, not proof. Select any lead to see its reasons and strength.
        </p>

        {model.leadEdges.length === 0 ? (
          <p style={{ color: 'var(--muted)' }}>
            No evidence-based leads found among the saved messages.
          </p>
        ) : (
          <ul className="case-plain-list">
            {visibleLeads.map((lead) => {
              const isSelected = selectedId === lead.id;
              return (
                <li key={lead.id}>
                  <button
                    type="button"
                    className={
                      isSelected
                        ? 'btn btn-primary btn-sm'
                        : 'btn btn-quiet btn-sm'
                    }
                    aria-pressed={isSelected}
                    onClick={() => setSelectedId(lead.id)}
                  >
                    {lead.label} · {strengthLabel(lead.strength)}
                    {lead.isSimulated ? ' · Simulated' : ''}
                  </button>
                  {viewMode === 'list' && (
                    <div className="thread-subline mt-1">
                      {lead.earliestEvidenceAt
                        ? `Earliest evidence: ${formatFullTime(lead.earliestEvidenceAt)}`
                        : 'Evidence time unavailable'}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Selected lead or node detail panel */}
      {selectedLead && (
        <div className="state-panel mt-4" aria-label="Selected lead details">
          <h3 className="mb-1">
            {selectedLead.label} · {strengthLabel(selectedLead.strength)}
            {selectedLead.isSimulated ? ' · Simulated' : ''}
          </h3>
          <p className="media-placeholder-meta mb-3">
            Leads only, not proof that these accounts belong to the same person
            or are coordinated.
          </p>
          <ul className="case-plain-list">
            {selectedLead.reasons.map((reason, idx) => {
              const key = `${selectedLead.id}-${reason.type}-${idx}`;
              const isRevealed = revealedQuoteKeys.has(key);
              const isConfirming = confirmingQuoteKey === key;

              if (reason.isHidden && reason.hiddenDetail) {
                return (
                  <li key={key}>
                    <strong>{reason.label}:</strong>{' '}
                    {isRevealed ? (
                      <>
                        <MaskedMessageText
                          text={reason.hiddenDetail}
                          resetEpoch={maskResetEpoch}
                          onRevealChange={onDetailRevealChange}
                        />{' '}
                        <button
                          type="button"
                          className="btn btn-quiet btn-sm"
                          onClick={() => {
                            setRevealedQuoteKeys((prev) => {
                              const next = new Set(prev);
                              next.delete(key);
                              return next;
                            });
                          }}
                        >
                          Hide quote
                        </button>
                      </>
                    ) : (
                      <>
                        <span>{reason.detail}</span>{' '}
                        {!isConfirming ? (
                          <button
                            type="button"
                            className="btn btn-quiet btn-sm"
                            onClick={() => setConfirmingQuoteKey(key)}
                          >
                            Show quote
                          </button>
                        ) : (
                          <span
                            role="group"
                            aria-label="Confirm showing hidden shared phrase"
                          >
                            <button
                              type="button"
                              autoFocus
                              className="btn btn-primary btn-sm"
                              onClick={() => setConfirmingQuoteKey(null)}
                            >
                              Keep hidden
                            </button>{' '}
                            <button
                              type="button"
                              className="btn btn-quiet btn-sm"
                              onClick={() => {
                                setConfirmingQuoteKey(null);
                                setRevealedQuoteKeys((prev) => {
                                  const next = new Set(prev);
                                  next.add(key);
                                  return next;
                                });
                              }}
                            >
                              Show message
                            </button>
                          </span>
                        )}
                      </>
                    )}
                    {reason.type === 'shared_threat_theme' && (
                      <div className="thread-subline">
                        Both accounts triggered the same harassment rule theme
                        (signal only, not proof of shared ownership).
                      </div>
                    )}
                    {reason.type === 'fuzzy_wording' &&
                      typeof reason.similarityScore === 'number' && (
                        <div className="thread-subline">
                          Paraphrased wording matched after masking private
                          details ({Math.round(reason.similarityScore * 100)}%
                          token overlap; lead only, not proof).
                        </div>
                      )}
                  </li>
                );
              }

              return (
                <li key={key}>
                  <strong>{reason.label}:</strong> {reason.detail}
                  {reason.type === 'shared_threat_theme' && (
                    <div className="thread-subline">
                      Both accounts triggered the same harassment rule theme
                      (signal only, not proof of shared ownership).
                    </div>
                  )}
                  {reason.type === 'fuzzy_wording' &&
                    typeof reason.similarityScore === 'number' && (
                      <div className="thread-subline">
                        Paraphrased wording matched after masking private
                        details ({Math.round(reason.similarityScore * 100)}%
                        token overlap; lead only, not proof).
                      </div>
                    )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {selectedNode && (
        <div className="state-panel mt-4" aria-label="Selected node details">
          <h3 className="mb-1">{selectedNode.label}</h3>
          <p className="thread-subline">
            {selectedNode.sublabel}
            {selectedNode.isSimulated ? ' · Simulated' : ''}
            {selectedNode.hasLead ? ' · Part of a lead' : ' · No lead'}
          </p>
        </div>
      )}

      {/* List of all saved nodes in List view (including items with no lead) */}
      {viewMode === 'list' && (
        <div className="state-panel mt-4" aria-label="Saved items in graph">
          <h2 className="mb-2">All saved items</h2>
          <p className="media-placeholder-meta mb-3">
            Includes every saved account, message, and image, even those with no
            lead.
          </p>
          <ul className="case-plain-list">
            {model.nodes.map((node) => (
              <li key={node.id}>
                <button
                  type="button"
                  className={
                    selectedId === node.id
                      ? 'btn btn-primary btn-sm'
                      : 'btn btn-quiet btn-sm'
                  }
                  onClick={() => setSelectedId(node.id)}
                >
                  {node.kind === 'account'
                    ? 'Account'
                    : node.kind === 'message'
                      ? 'Message'
                      : 'Image'}
                  : {node.label}
                </button>{' '}
                <span className="thread-subline">
                  {node.sublabel}
                  {node.hasLead ? '' : ' · No lead'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
