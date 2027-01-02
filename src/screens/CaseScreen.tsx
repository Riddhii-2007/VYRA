import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  LANGUAGE_LABELS,
  type Account,
  type Incident,
  type MediaItem,
  type Message,
} from '../types/domain';
import {
  formatFullTime,
  formatShortTime,
  htmlLangForLanguage,
  scriptClassForLanguage,
} from '../utils/format';
import { headingFontClass } from '../utils/script';
import {
  buildTimelineAxis,
  computeCaseTimeline,
  positionPercent,
  type TimelineBurst,
} from '../utils/timeline';
import { AttachmentCard } from '../components/AttachmentCard';
import { VyraLoader } from '../components/VyraLoader';
import { MaskedMessageText } from '../components/MaskedMessageText';
import { ProtectedMessageGate } from '../components/ProtectedMessageGate';
import { maskPrivateDetails } from '../detection/privateDetails';
import {
  CATEGORY_LABELS,
  formatInferenceMs,
  type MessageDetectionResult,
} from '../detection/types';
import type { AccountLink } from '../linking/types';
import type { ImageReuseMatch } from '../linking/imageReuse';
import {
  MANIPULATION_VERDICT_LABELS,
  type StoredManipulationCheck,
} from '../media/imageForensics';
import type { ScreenLoadState } from './InboxScreen';

interface CaseScreenProps {
  incident: Incident;
  accounts: Account[];
  messages: Message[];
  media: MediaItem[];
  loadState?: ScreenLoadState;
  errorMessage?: string;
  onRetry?: () => void;
  onRemoveMessage: (messageId: string) => void;
  onUpdateUserNote: (note: string) => void;
  onGoToInbox: () => void;
  onRestoreDemoCase: () => void;
  onOpenComplaintHelper?: () => void;
  onOpenAttackGraph?: () => void;
  onOpenEvidence?: () => void;
  onOpenAiReview?: () => void;
  perceptualHashes?: Record<
    string,
    { hash: string | null; error: string | null }
  >;
  imageReuseMatches?: Record<string, ImageReuseMatch[]>;
  manipulationChecks?: Record<string, StoredManipulationCheck | null>;
  detectionResults?: Map<string, MessageDetectionResult>;
  releasedMessageIds?: Set<string>;
  onToggleReleaseMessage?: (messageId: string) => void;
  maskResetEpoch?: number;
  demoResetEpoch?: number;
  onDetailRevealChange?: (hasRevealed: boolean) => void;
  accountLinks?: AccountLink[];
  cases?: Incident[];
  activeCaseId?: string;
  onSelectCase?: (caseId: string) => void;
  onCreateNewCase?: (title: string) => void;
}

function formatAxisTick(timeMs: number, isBurstMode: boolean): string {
  const date = new Date(timeMs);
  if (isBurstMode) {
    return new Intl.DateTimeFormat('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  }
  return formatShortTime(date.toISOString());
}

export function CaseScreen({
  incident,
  accounts,
  messages,
  media,
  loadState = 'ready',
  errorMessage,
  onRetry,
  onRemoveMessage,
  onUpdateUserNote,
  onGoToInbox,
  onRestoreDemoCase,
  onOpenComplaintHelper,
  onOpenAttackGraph,
  onOpenEvidence,
  onOpenAiReview,
  perceptualHashes,
  imageReuseMatches,
  manipulationChecks,
  detectionResults,
  releasedMessageIds,
  onToggleReleaseMessage,
  maskResetEpoch = 0,
  demoResetEpoch = 0,
  onDetailRevealChange,
  accountLinks = [],
  cases,
  activeCaseId,
  onSelectCase,
  onCreateNewCase,
}: CaseScreenProps) {
  const [draftNote, setDraftNote] = useState(incident.userNote);
  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(null);
  const [timelineMode, setTimelineMode] = useState<'full' | 'burst'>('full');
  const [activeBurstIndex, setActiveBurstIndex] = useState(0);
  const [revealedLinkKeys, setRevealedLinkKeys] = useState<Set<string>>(
    () => new Set()
  );
  const [confirmingLinkKey, setConfirmingLinkKey] = useState<string | null>(
    null
  );
  const [creatingCase, setCreatingCase] = useState(false);
  const [newCaseTitle, setNewCaseTitle] = useState('');
  const cancelNewCaseBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setDraftNote(incident.userNote);
  }, [incident.userNote, demoResetEpoch]);

  // Clear selection and revealed quotes whenever active case switches.
  useEffect(() => {
    setSelectedMessageId(null);
    setActiveBurstIndex(0);
    setRevealedLinkKeys(new Set());
    setConfirmingLinkKey(null);
  }, [incident.id]);

  // Focus Cancel only when opening the New case form (never while typing title).
  useEffect(() => {
    if (creatingCase) {
      cancelNewCaseBtnRef.current?.focus();
    }
  }, [creatingCase]);

  // Re-hide any revealed shared-phrase evidence on Quick hide or auto-lock.
  useEffect(() => {
    setRevealedLinkKeys(new Set());
    setConfirmingLinkKey(null);
  }, [maskResetEpoch]);

  const accountById = useMemo(
    () => new Map(accounts.map((acc) => [acc.id, acc])),
    [accounts]
  );
  const mediaById = useMemo(
    () => new Map(media.map((item) => [item.id, item])),
    [media]
  );

  const caseMessages = useMemo(() => {
    const idSet = new Set(incident.messageIds);
    return messages.filter((m) => idSet.has(m.id));
  }, [incident.messageIds, messages]);

  const timeline = useMemo(
    () => computeCaseTimeline(caseMessages, accounts),
    [caseMessages, accounts]
  );

  const hasBursts = timeline.bursts.length > 0;
  const safeBurstIndex = hasBursts
    ? Math.min(activeBurstIndex, timeline.bursts.length - 1)
    : 0;
  const activeBurst: TimelineBurst | null = hasBursts
    ? timeline.bursts[safeBurstIndex]!
    : null;
  const effectiveMode: 'full' | 'burst' =
    timelineMode === 'burst' && activeBurst ? 'burst' : 'full';

  const axis = useMemo(
    () => buildTimelineAxis(timeline, effectiveMode, activeBurst),
    [timeline, effectiveMode, activeBurst]
  );

  const activeBurstIdSet = useMemo(
    () => new Set(activeBurst?.messageIds ?? []),
    [activeBurst]
  );

  const visibleMessages = useMemo(() => {
    if (effectiveMode === 'burst' && activeBurst) {
      return timeline.sortedMessages.filter((m) => activeBurstIdSet.has(m.id));
    }
    return timeline.sortedMessages;
  }, [timeline.sortedMessages, effectiveMode, activeBurst, activeBurstIdSet]);

  const selectedIndex = useMemo(() => {
    if (timeline.sortedMessages.length === 0) {
      return -1;
    }
    if (selectedMessageId) {
      const idx = timeline.sortedMessages.findIndex(
        (m) => m.id === selectedMessageId
      );
      if (idx !== -1) {
        return idx;
      }
    }
    if (activeBurst && activeBurst.messageIds.length > 0) {
      const burstIdx = timeline.sortedMessages.findIndex(
        (m) => m.id === activeBurst.messageIds[0]
      );
      if (burstIdx !== -1) {
        return burstIdx;
      }
    }
    return 0;
  }, [timeline.sortedMessages, selectedMessageId, activeBurst]);

  const selectedMessage =
    selectedIndex >= 0 ? timeline.sortedMessages[selectedIndex]! : null;

  const participatingAccounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const msg of timeline.sortedMessages) {
      if (msg.direction === 'incoming') {
        counts.set(msg.accountId, (counts.get(msg.accountId) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .map(([accountId, count]) => ({
        account: accountById.get(accountId),
        count,
      }))
      .filter(
        (entry): entry is { account: Account; count: number } =>
          Boolean(entry.account)
      );
  }, [timeline.sortedMessages, accountById]);

  const referencedMedia = useMemo(() => {
    const seen = new Set<string>();
    const items: Array<{ item: MediaItem; attachedByCount: number; isHeld: boolean }> = [];
    const accountsByMedia = new Map<string, Set<string>>();
    const heldMediaIds = new Set<string>();

    for (const msg of timeline.sortedMessages) {
      const msgHeld =
        detectionResults?.get(msg.id)?.action === 'hold' &&
        !(releasedMessageIds?.has(msg.id) ?? false);
      for (const mediaId of msg.mediaIds) {
        if (msgHeld) {
          // Fail closed: mask media filenames whenever any referencing message is held.
          heldMediaIds.add(mediaId);
        }
        let senders = accountsByMedia.get(mediaId);
        if (!senders) {
          senders = new Set<string>();
          accountsByMedia.set(mediaId, senders);
        }
        senders.add(msg.accountId);
        if (!seen.has(mediaId)) {
          seen.add(mediaId);
          const mediaItem = mediaById.get(mediaId);
          if (mediaItem) {
            items.push({ item: mediaItem, attachedByCount: 0, isHeld: false });
          }
        }
      }
    }

    // Also include real uploaded/imported media scoped directly to this case.
    for (const mediaId of incident.mediaIds) {
      if (!seen.has(mediaId)) {
        const mediaItem = mediaById.get(mediaId);
        if (mediaItem) {
          seen.add(mediaId);
          items.push({ item: mediaItem, attachedByCount: 0, isHeld: false });
        }
      }
    }

    return items.map((entry) => ({
      ...entry,
      attachedByCount: accountsByMedia.get(entry.item.id)?.size ?? 0,
      isHeld: heldMediaIds.has(entry.item.id),
    }));
  }, [
    timeline.sortedMessages,
    incident.mediaIds,
    mediaById,
    detectionResults,
    releasedMessageIds,
  ]);

  // Mobile groups consecutive messages belonging to the same burst into one shaded band
  const mobileGroups = useMemo(() => {
    const burstByMsgId = new Map<string, TimelineBurst>();
    for (const burst of timeline.bursts) {
      for (const id of burst.messageIds) {
        burstByMsgId.set(id, burst);
      }
    }

    const groups: Array<{
      key: string;
      burst: TimelineBurst | null;
      items: Message[];
    }> = [];

    for (const msg of visibleMessages) {
      const burst = burstByMsgId.get(msg.id) ?? null;
      const last = groups[groups.length - 1];
      if (burst && last?.burst?.id === burst.id) {
        last.items.push(msg);
      } else {
        groups.push({
          key: burst ? `${burst.id}-${msg.id}` : msg.id,
          burst,
          items: [msg],
        });
      }
    }

    return groups;
  }, [visibleMessages, timeline.bursts]);

  const noteChanged = draftNote !== incident.userNote;
  const summaryParts = [
    `${timeline.sortedMessages.length} ${
      timeline.sortedMessages.length === 1 ? 'saved message' : 'saved messages'
    }`,
    `${timeline.incomingAccountCount} ${
      timeline.incomingAccountCount === 1 ? 'account' : 'accounts'
    }`,
    timeline.sortedMessages.length > 1 ? `${timeline.spanLabel} span` : null,
    timeline.bursts.length > 0
      ? `${timeline.bursts.length} ${
          timeline.bursts.length === 1 ? 'close burst' : 'close bursts'
        }`
      : 'no close bursts',
  ].filter(Boolean);

  function handleStepMessage(delta: -1 | 1) {
    if (timeline.sortedMessages.length === 0 || selectedIndex < 0) {
      return;
    }
    const nextIdx = selectedIndex + delta;
    if (nextIdx >= 0 && nextIdx < timeline.sortedMessages.length) {
      setSelectedMessageId(timeline.sortedMessages[nextIdx]!.id);
    }
  }

  function handleMarkerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      handleStepMessage(1);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      handleStepMessage(-1);
    }
  }

  function handleFocusBurst(burstIndex: number) {
    setActiveBurstIndex(burstIndex);
    setTimelineMode('burst');
    const burst = timeline.bursts[burstIndex];
    if (burst && burst.messageIds.length > 0) {
      setSelectedMessageId(burst.messageIds[0]!);
    }
  }

  function markerAriaLabel(msg: Message): string {
    const sender = accountById.get(msg.accountId);
    const name =
      msg.direction === 'outgoing'
        ? `Your reply`
        : sender?.displayName ?? msg.accountId;
    const attachment = msg.mediaIds.length > 0 ? ', includes attachment' : '';
    return `${name}, ${formatFullTime(msg.claimedAt)}${attachment}. Select to read.`;
  }

  const selectedSender = selectedMessage
    ? accountById.get(selectedMessage.accountId)
    : undefined;
  const selectedMedia = selectedMessage
    ? selectedMessage.mediaIds
        .map((id) => mediaById.get(id))
        .filter((item): item is MediaItem => Boolean(item))
    : [];

  return (
    <section aria-labelledby="case-heading">
      <div className="screen-header">
        <div>
          <h1
            id="case-heading"
            className={`h1-spacious ${headingFontClass(incident.title)}`}
          >
            {incident.title}
          </h1>
          <p className="screen-subtitle">
            Review when messages arrived across separate accounts. Nothing is
            automatically linked or scored yet.
          </p>
          {loadState === 'ready' && timeline.sortedMessages.length > 0 && (
            <p className="case-summary-strip">{summaryParts.join(' · ')}</p>
          )}
        </div>
        <span className="sim-note">
          {(() => {
            const hasSim =
              timeline.sortedMessages.some((m) => m.isSimulated) ||
              referencedMedia.some((r) => r.item.isSimulated);
            const hasReal =
              timeline.sortedMessages.some((m) => !m.isSimulated) ||
              referencedMedia.some((r) => !r.item.isSimulated);
            if (hasSim && hasReal) return 'Mixed (Simulated + real)';
            if (hasReal) return 'Local case data';
            return 'Simulated environment';
          })()}
        </span>
      </div>

      {cases && cases.length > 0 && (onSelectCase || onCreateNewCase) && (
        <div
          className="state-panel mt-4"
          aria-label="Case switcher"
          style={{ padding: '12px 16px' }}
        >
          <div className="flex flex-wrap items-end gap-3">
            {onSelectCase && (
              <div
                className="filter-field"
                style={{ flex: '1 1 240px', maxWidth: '420px' }}
              >
                <label htmlFor="case-selector" className="filter-label">
                  Active case ({cases.length})
                </label>
                <select
                  id="case-selector"
                  className="field-select"
                  value={activeCaseId ?? incident.id}
                  onChange={(e) => onSelectCase(e.target.value)}
                >
                  {cases.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title} ({c.messageIds.length}{' '}
                      {c.messageIds.length === 1 ? 'msg' : 'msgs'}
                      {c.isSimulated ? ', Simulated' : ''})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {onCreateNewCase && !creatingCase && (
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                onClick={() => {
                  setNewCaseTitle('');
                  setCreatingCase(true);
                }}
              >
                New case
              </button>
            )}
          </div>

          {onCreateNewCase && creatingCase && (
            <form
              className="mt-3"
              role="group"
              aria-label="Create a new case"
              onSubmit={(e) => {
                e.preventDefault();
                const cleaned = newCaseTitle.trim();
                if (!cleaned) {
                  return;
                }
                setCreatingCase(false);
                setNewCaseTitle('');
                onCreateNewCase(cleaned);
              }}
            >
              <div className="flex flex-wrap items-end gap-3">
                <div
                  className="filter-field"
                  style={{ flex: '1 1 240px', maxWidth: '420px' }}
                >
                  <label htmlFor="case-new-title" className="filter-label">
                    New case title
                  </label>
                  <input
                    id="case-new-title"
                    type="text"
                    className="field-input"
                    value={newCaseTitle}
                    onChange={(e) => setNewCaseTitle(e.target.value)}
                    placeholder="e.g. Late-night messages"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    className="btn btn-primary btn-sm"
                    disabled={!newCaseTitle.trim()}
                  >
                    Create case
                  </button>
                  <button
                    ref={cancelNewCaseBtnRef}
                    type="button"
                    className="btn btn-quiet btn-sm"
                    onClick={() => {
                      setCreatingCase(false);
                      setNewCaseTitle('');
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      )}

      {loadState === 'loading' && (
        <VyraLoader
          variant="inline"
          label="Preparing the saved case timeline."
          lines={['75%', '55%']}
        />
      )}

      {loadState === 'error' && (
        <div className="state-panel state-panel-error mt-6" role="alert">
          <h3 className="mb-2">Could not load this case</h3>
          <p className="mb-4">
            {errorMessage ??
              'Reading the saved case failed. Your original messages remain in the inbox.'}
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
          <div className="case-timeline-section">
            <div className="timeline-toolbar">
              <h2>Timeline</h2>

              {hasBursts && (
                <div
                  className="timeline-view-tabs"
                  role="group"
                  aria-label="Timeline range"
                >
                  <button
                    type="button"
                    className="view-tab"
                    aria-pressed={effectiveMode === 'full'}
                    onClick={() => setTimelineMode('full')}
                  >
                    Full span
                  </button>
                  <button
                    type="button"
                    className="view-tab"
                    aria-pressed={effectiveMode === 'burst'}
                    onClick={() => setTimelineMode('burst')}
                  >
                    Focus on burst
                  </button>
                </div>
              )}
            </div>

            {timeline.sortedMessages.length === 0 ? (
              <div className="state-panel">
                <h3 className="mb-2">No messages saved in this case yet</h3>
                <p className="mb-4" style={{ color: 'var(--color-muted)' }}>
                  You decide what belongs here. Pick any message from the inbox to
                  add it, or restore the starting sample messages.
                </p>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={onGoToInbox}
                  >
                    Open inbox
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={onRestoreDemoCase}
                  >
                    Restore demo messages
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="timeline-legend" aria-label="Marker key">
                  <span className="legend-item">
                    <span className="marker-glyph" aria-hidden="true" />
                    Message
                  </span>
                  <span className="legend-item">
                    <span
                      className="marker-glyph marker-glyph-media"
                      aria-hidden="true"
                    />
                    Includes attachment
                  </span>
                  <span className="legend-item">
                    <span
                      className="marker-glyph marker-glyph-outgoing"
                      aria-hidden="true"
                    />
                    Your reply
                  </span>
                  <span className="legend-item">
                    <span
                      className="marker-glyph marker-glyph-selected"
                      aria-hidden="true"
                    />
                    Selected
                  </span>
                </div>

                {effectiveMode === 'burst' && activeBurst && (
                  <p className="timeline-focus-note">
                    Showing {formatFullTime(new Date(activeBurst.startMs).toISOString())}{' '}
                    to {formatFullTime(new Date(activeBurst.endMs).toISOString())} (
                    {activeBurst.messageCount} messages in{' '}
                    {activeBurst.durationMinutes}m across {activeBurst.accountCount}{' '}
                    {activeBurst.accountCount === 1 ? 'account' : 'accounts'}).
                  </p>
                )}

                {/* Desktop horizontal account swimlanes */}
                <div
                  className="swimlane-desktop"
                  aria-label="Account timeline swimlanes"
                >
                  <div className="swimlane-board">
                    {timeline.bursts.length > 0 && (
                      <div className="swimlane-burst-header">
                        {timeline.bursts.map((burst, idx) => {
                          if (
                            effectiveMode === 'burst' &&
                            activeBurst?.id !== burst.id
                          ) {
                            return null;
                          }
                          const leftPct = positionPercent(burst.startMs, axis);
                          const rightPct = positionPercent(burst.endMs, axis);
                          const centerPct = Math.max(
                            14,
                            Math.min(86, (leftPct + rightPct) / 2)
                          );
                          return (
                            <button
                              key={burst.id}
                              type="button"
                              className="burst-jump-btn"
                              style={{ left: `${centerPct}%` }}
                              onClick={() => handleFocusBurst(idx)}
                            >
                              Burst: {burst.messageCount} in{' '}
                              {burst.durationMinutes}m
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div
                      className="swimlane-burst-layer"
                      aria-hidden="true"
                      style={{
                        gridRow: `${hasBursts ? 2 : 1} / span ${timeline.lanes.length}`,
                      }}
                    >
                      {timeline.bursts.map((burst) => {
                        if (
                          effectiveMode === 'burst' &&
                          activeBurst?.id !== burst.id
                        ) {
                          return null;
                        }
                        const leftPct = positionPercent(burst.startMs, axis);
                        const rightPct = positionPercent(burst.endMs, axis);
                        return (
                          <div
                            key={burst.id}
                            className="swimlane-burst-band"
                            style={{
                              left: `${leftPct}%`,
                              width: `${Math.max(1.5, rightPct - leftPct)}%`,
                            }}
                          />
                        );
                      })}
                    </div>

                    {timeline.lanes.map((lane, laneIndex) => {
                      const rowIndex = (hasBursts ? 2 : 1) + laneIndex;
                      const lanePoints =
                        effectiveMode === 'burst' && activeBurst
                          ? lane.points.filter((p) =>
                              activeBurstIdSet.has(p.message.id)
                            )
                          : lane.points;

                      // Apply tiny vertical offset only when two markers share nearly identical x%
                      const placedPositions: Array<{ pct: number; yOffset: number }> = [];

                      return (
                        <Fragment key={lane.id}>
                          <div
                            className="swimlane-label"
                            style={{ gridRow: rowIndex }}
                          >
                            <span className="swimlane-label-name">
                              {lane.account.displayName}
                            </span>
                            <span className="swimlane-label-meta">
                              {lane.account.handle} · {lane.incomingCount}{' '}
                              {lane.incomingCount === 1 ? 'message' : 'messages'}
                            </span>
                          </div>

                          <div
                            className="swimlane-track"
                            style={{ gridRow: rowIndex }}
                            role="group"
                            aria-label={`${lane.account.displayName} timeline`}
                          >
                            {lanePoints.map((point) => {
                              const pct = positionPercent(point.timeMs, axis);
                              let yOffset = 0;
                              if (effectiveMode === 'full') {
                                const closeCount = placedPositions.filter(
                                  (prev) => Math.abs(prev.pct - pct) < 3
                                ).length;
                                if (closeCount > 0) {
                                  yOffset = closeCount % 2 === 1 ? -11 : 11;
                                }
                              }
                              placedPositions.push({ pct, yOffset });

                              const isSelected =
                                selectedMessage?.id === point.message.id;
                              const glyphClasses = [
                                'marker-glyph',
                                point.hasMedia ? 'marker-glyph-media' : '',
                                point.isOutgoing ? 'marker-glyph-outgoing' : '',
                              ]
                                .filter(Boolean)
                                .join(' ');

                              return (
                                <button
                                  key={point.message.id}
                                  type="button"
                                  className="timeline-dot-btn"
                                  style={{
                                    left: `${pct}%`,
                                    top: `calc(50% + ${yOffset}px)`,
                                  }}
                                  aria-pressed={isSelected}
                                  aria-label={markerAriaLabel(point.message)}
                                  onClick={() =>
                                    setSelectedMessageId(point.message.id)
                                  }
                                  onKeyDown={handleMarkerKeyDown}
                                >
                                  <span
                                    className={glyphClasses}
                                    aria-hidden="true"
                                  />
                                </button>
                              );
                            })}
                          </div>
                        </Fragment>
                      );
                    })}

                    <div
                      className="swimlane-axis"
                      aria-hidden="true"
                      style={{
                        gridRow: (hasBursts ? 2 : 1) + timeline.lanes.length,
                      }}
                    >
                      {axis.ticks.map((tick, index) => {
                        const isFirst = index === 0;
                        const isLast = index === axis.ticks.length - 1;
                        return (
                          <span
                            key={`${tick.timeMs}-${index}`}
                            className={`axis-tick ${
                              isFirst
                                ? 'axis-tick-start'
                                : isLast
                                  ? 'axis-tick-end'
                                  : ''
                            }`}
                            style={{ left: `${tick.percent}%` }}
                          >
                            {formatAxisTick(
                              tick.timeMs,
                              effectiveMode === 'burst'
                            )}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Mobile vertical chronological timeline */}
                <div
                  className="timeline-mobile"
                  aria-label="Vertical message timeline"
                >
                  <ol className="timeline-mobile-list">
                    {mobileGroups.map((group) => (
                      <li key={group.key} className="timeline-mobile-group">
                        {group.burst && (
                          <div className="timeline-mobile-burst-head">
                            Close burst: {group.burst.messageCount} messages in{' '}
                            {group.burst.durationMinutes}m across{' '}
                            {group.burst.accountCount}{' '}
                            {group.burst.accountCount === 1
                              ? 'account'
                              : 'accounts'}
                          </div>
                        )}
                        <ol className="m-0 p-0 list-none">
                          {group.items.map((msg) => {
                            const sender = accountById.get(msg.accountId);
                            const isSelected = selectedMessage?.id === msg.id;
                            const isOutgoing = msg.direction === 'outgoing';
                            const glyphClasses = [
                              'marker-glyph',
                              msg.mediaIds.length > 0 ? 'marker-glyph-media' : '',
                              isOutgoing ? 'marker-glyph-outgoing' : '',
                              isSelected ? 'marker-glyph-selected' : '',
                            ]
                              .filter(Boolean)
                              .join(' ');

                            return (
                              <li
                                key={msg.id}
                                className={`timeline-mobile-item ${
                                  group.burst ? 'timeline-mobile-item-burst' : ''
                                }`}
                              >
                                <button
                                  type="button"
                                  className="timeline-mobile-btn"
                                  aria-pressed={isSelected}
                                  aria-label={markerAriaLabel(msg)}
                                  onClick={() => setSelectedMessageId(msg.id)}
                                >
                                  <span
                                    className="timeline-mobile-marker"
                                    aria-hidden="true"
                                  >
                                    <span className={glyphClasses} />
                                  </span>
                                  <span className="timeline-mobile-content">
                                    <span className="timeline-mobile-top">
                                      <span className="timeline-mobile-sender">
                                        {isOutgoing
                                          ? 'Your reply'
                                          : sender?.displayName ?? msg.accountId}
                                      </span>
                                      <span className="timeline-mobile-time">
                                        {formatShortTime(msg.claimedAt)}
                                      </span>
                                    </span>
                                    <span
                                      className={`timeline-mobile-snippet ${scriptClassForLanguage(
                                        msg.language
                                      )}`}
                                      lang={htmlLangForLanguage(msg.language)}
                                    >
                                      {detectionResults?.get(msg.id)?.action ===
                                        'hold' && !releasedMessageIds?.has(msg.id)
                                        ? 'Held in Protected View (Rule-based).'
                                        : maskPrivateDetails(msg.text)}
                                    </span>
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                        </ol>
                      </li>
                    ))}
                  </ol>
                </div>

                {/* Large selected message reader below the timeline */}
                {selectedMessage && (
                  <article
                    className="case-reader"
                    aria-label="Selected saved message"
                  >
                    <div className="case-reader-nav">
                      <span className="case-reader-position">
                        Message {selectedIndex + 1} of{' '}
                        {timeline.sortedMessages.length}
                      </span>
                      <div className="case-reader-steppers">
                        <button
                          type="button"
                          className="btn btn-quiet btn-sm"
                          disabled={selectedIndex <= 0}
                          onClick={() => handleStepMessage(-1)}
                        >
                          Previous
                        </button>
                        <button
                          type="button"
                          className="btn btn-quiet btn-sm"
                          disabled={
                            selectedIndex >= timeline.sortedMessages.length - 1
                          }
                          onClick={() => handleStepMessage(1)}
                        >
                          Next
                        </button>
                      </div>
                    </div>

                    <div className="case-reader-sender">
                      <div>
                        <span className="message-sender">
                          {selectedMessage.direction === 'outgoing'
                            ? 'Your reply'
                            : selectedSender?.displayName ??
                              selectedMessage.accountId}
                        </span>{' '}
                        <span className="message-handle">
                          {selectedSender?.handle ?? selectedMessage.accountId}
                        </span>
                      </div>
                      <span className="message-meta-inline">
                        {LANGUAGE_LABELS[selectedMessage.language]} · Not analysed
                        yet
                      </span>
                    </div>

                    {(() => {
                      const detection = detectionResults?.get(selectedMessage.id);
                      const isHeld = detection?.action === 'hold';
                      const isReleased =
                        releasedMessageIds?.has(selectedMessage.id) ?? false;
                      if (isHeld && !isReleased && detection) {
                        return (
                          <div className="my-3">
                            <ProtectedMessageGate
                              detection={detection}
                              onConfirmRelease={() =>
                                onToggleReleaseMessage?.(selectedMessage.id)
                              }
                            />
                          </div>
                        );
                      }
                      return (
                        <>
                          {detection && isHeld && isReleased && (
                            <div
                              className="media-placeholder mb-3"
                              role="note"
                              style={{
                                borderLeft: '3px solid var(--color-danger)',
                              }}
                            >
                              <p className="media-placeholder-title">
                                Rule-based: Hold (released by you) ·{' '}
                                {CATEGORY_LABELS[detection.category]}
                              </p>
                              <p className="media-placeholder-meta">
                                {detection.reason} (
                                {formatInferenceMs(detection.inferenceMs)})
                              </p>
                              {onToggleReleaseMessage && (
                                <div className="mt-2">
                                  <button
                                    type="button"
                                    className="btn btn-quiet btn-sm"
                                    onClick={() =>
                                      onToggleReleaseMessage(selectedMessage.id)
                                    }
                                  >
                                    Hide again
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                          <MaskedMessageText
                            text={selectedMessage.text}
                            resetEpoch={maskResetEpoch}
                            onRevealChange={onDetailRevealChange}
                            className={`case-reader-text ${scriptClassForLanguage(
                              selectedMessage.language
                            )}`}
                            lang={htmlLangForLanguage(selectedMessage.language)}
                          />
                          {selectedMedia.map((item) => (
                            <AttachmentCard
                              key={item.id}
                              item={item}
                              resetEpoch={maskResetEpoch}
                            />
                          ))}
                        </>
                      );
                    })()}

                    <div className="case-reader-meta">
                      <span className="case-reader-times">
                        Claimed: {formatFullTime(selectedMessage.claimedAt)} ·
                        Imported: {formatFullTime(selectedMessage.importedAt)}
                      </span>
                      <button
                        type="button"
                        className="btn btn-text btn-sm"
                        onClick={() => onRemoveMessage(selectedMessage.id)}
                      >
                        Remove from case
                      </button>
                    </div>
                  </article>
                )}
              </>
            )}
          </div>

          <div className="case-details-grid">
            <div>
              <div className="case-detail-block">
                <h3>Accounts in saved messages</h3>
                {participatingAccounts.length === 0 ? (
                  <p className="screen-subtitle">
                    No incoming accounts in this case right now.
                  </p>
                ) : (
                  <ul className="case-plain-list">
                    {participatingAccounts.map(({ account, count }) => (
                      <li key={account.id}>
                        <div style={{ fontWeight: 700 }}>
                          {account.displayName}
                        </div>
                        <div className="thread-subline">
                          {account.handle} · {count}{' '}
                          {count === 1 ? 'message' : 'messages'} ·{' '}
                          {account.contextNote}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {accountLinks.length > 0 && (
                <div
                  className="case-detail-block"
                  aria-label="What connects them"
                >
                  <h3>What connects them (Leads only)</h3>
                  <p className="thread-subline mb-2">
                    Leads only, not proof that separate accounts belong to the
                    same person or are coordinated.
                  </p>
                  {onOpenAttackGraph && (
                    <div className="mb-3">
                      <button
                        type="button"
                        className="btn btn-quiet btn-sm"
                        onClick={onOpenAttackGraph}
                      >
                        Open attack graph
                      </button>
                    </div>
                  )}
                  <ul className="case-plain-list">
                    {accountLinks.map((link) => {
                      const accA = accountById.get(link.accountIds[0]);
                      const accB = accountById.get(link.accountIds[1]);
                      const labelA = accA
                        ? `${accA.displayName} (${accA.handle})`
                        : link.accountIds[0];
                      const labelB = accB
                        ? `${accB.displayName} (${accB.handle})`
                        : link.accountIds[1];
                      const strengthLabel =
                        link.strength === 'strong'
                          ? 'Strong lead'
                          : link.strength === 'moderate'
                            ? 'Moderate lead'
                            : 'Weak lead';
                      return (
                        <li key={link.id}>
                          <div style={{ fontWeight: 700 }}>
                            {labelA} · {labelB} — {strengthLabel}
                            {link.isSimulated
                              ? ' (includes Simulated placeholder)'
                              : ''}
                          </div>
                          <ul className="thread-subline mt-1">
                            {link.reasons.map((reason, idx) => {
                              const reasonKey = `${link.id}-${reason.type}-${idx}`;
                              const isRevealed =
                                revealedLinkKeys.has(reasonKey);
                              const isConfirming =
                                confirmingLinkKey === reasonKey;

                              if (reason.isHidden && reason.hiddenDetail) {
                                return (
                                  <li key={reasonKey}>
                                    <div>
                                      {reason.label}:{' '}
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
                                              setRevealedLinkKeys((prev) => {
                                                const next = new Set(prev);
                                                next.delete(reasonKey);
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
                                              onClick={() =>
                                                setConfirmingLinkKey(reasonKey)
                                              }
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
                                                onClick={() =>
                                                  setConfirmingLinkKey(null)
                                                }
                                              >
                                                Keep hidden
                                              </button>{' '}
                                              <button
                                                type="button"
                                                className="btn btn-quiet btn-sm"
                                                onClick={() => {
                                                  setConfirmingLinkKey(null);
                                                  setRevealedLinkKeys(
                                                    (prev) => {
                                                      const next = new Set(
                                                        prev
                                                      );
                                                      next.add(reasonKey);
                                                      return next;
                                                    }
                                                  );
                                                }}
                                              >
                                                Show message
                                              </button>
                                            </span>
                                          )}
                                        </>
                                      )}
                                    </div>
                                  </li>
                                );
                              }

                              return (
                                <li key={reasonKey}>
                                  {reason.label}: {reason.detail}
                                </li>
                              );
                            })}
                          </ul>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              <div className="case-detail-block">
                <h3>Attached media</h3>
                {referencedMedia.length === 0 ? (
                  <p className="screen-subtitle">
                    No image placeholders attached to saved messages.
                  </p>
                ) : (
                  <ul className="case-plain-list">
                    {referencedMedia.map(({ item, attachedByCount, isHeld }) => {
                      const trimmedName =
                        typeof item.fileName === 'string'
                          ? item.fileName.trim()
                          : '';
                      const displayFileName =
                        trimmedName.length > 0 ? trimmedName : 'Unnamed image';
                      const pHash = perceptualHashes?.[item.id]?.hash ?? item.perceptualHash;
                      const reuseCount = imageReuseMatches?.[item.id]?.length ?? 0;
                      const manipCheck = manipulationChecks?.[item.id] ?? null;
                      return (
                        <li key={item.id}>
                          <div style={{ fontWeight: 700 }}>
                            {isHeld
                              ? 'Held image (Protected View)'
                              : item.placeholderLabel}
                          </div>
                          <div className="thread-subline">
                            {isHeld
                              ? 'Filename hidden in Protected View'
                              : displayFileName}{' '}
                            ·{' '}
                            {attachedByCount > 0
                              ? `Attached in ${attachedByCount} ${
                                  attachedByCount === 1
                                    ? 'account thread'
                                    : 'account threads'
                                }`
                              : 'Attached directly to this case'}{' '}
                            ·{' '}
                            {item.sha256
                              ? `SHA-256: ${item.sha256.slice(0, 10)}…${item.sha256.slice(-4)}`
                              : 'No file fingerprint yet'}
                          </div>
                          {(pHash || reuseCount > 0 || manipCheck) && (
                            <div className="thread-subline mt-1">
                              {pHash ? `dHash: ${pHash}` : ''}
                              {pHash && (reuseCount > 0 || manipCheck) ? ' · ' : ''}
                              {reuseCount > 0
                                ? `${reuseCount} reuse lead${reuseCount === 1 ? '' : 's'} (not proof)`
                                : ''}
                              {reuseCount > 0 && manipCheck ? ' · ' : ''}
                              {manipCheck
                                ? `Manipulation check: ${MANIPULATION_VERDICT_LABELS[manipCheck.verdict]} (heuristic, not proof)`
                                : ''}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>

            <div>
              <label htmlFor="case-note-input" className="case-note-label">
                Your private note
              </label>
              <textarea
                id="case-note-input"
                className="field-input case-note-area"
                rows={5}
                value={draftNote}
                onChange={(e) => setDraftNote(e.target.value)}
              />
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!noteChanged}
                  onClick={() => onUpdateUserNote(draftNote)}
                >
                  Save note
                </button>
                {onOpenComplaintHelper && (
                  <button
                    type="button"
                    className="btn btn-quiet btn-sm"
                    onClick={onOpenComplaintHelper}
                  >
                    Open complaint helper
                  </button>
                )}
                {onOpenEvidence && (
                  <button
                    type="button"
                    className="btn btn-quiet btn-sm"
                    onClick={onOpenEvidence}
                  >
                    Open evidence &amp; 3D chain
                  </button>
                )}
                {onOpenAiReview && (
                  <button
                    type="button"
                    className="btn btn-quiet btn-sm"
                    onClick={onOpenAiReview}
                  >
                    Review case with AI (optional)
                  </button>
                )}
                {noteChanged && (
                  <button
                    type="button"
                    className="btn btn-text btn-sm"
                    onClick={() => setDraftNote(incident.userNote)}
                  >
                    Discard edit
                  </button>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
