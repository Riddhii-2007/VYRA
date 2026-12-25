import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import '../styles/inbox3d.css';
import { AttachmentCard } from '../components/AttachmentCard';
import {
  CATEGORY_LABELS,
  formatInferenceMs,
  type MessageDetectionResult,
} from '../detection/types';
import { compareEarlyWarning } from '../detection/earlyWarning';
import { maskPrivateDetails } from '../detection/privateDetails';
import { MaskedMessageText } from '../components/MaskedMessageText';
import { ProtectedMessageGate } from '../components/ProtectedMessageGate';
import {
  LANGUAGE_LABELS,
  type Account,
  type LanguageCode,
  type MediaItem,
  type Message,
} from '../types/domain';
import {
  formatFullTime,
  formatShortTime,
  htmlLangForLanguage,
  scriptClassForLanguage,
} from '../utils/format';

export type ScreenLoadState = 'ready' | 'loading' | 'error';

export interface InboxViewState {
  searchQuery: string;
  languageFilter: 'all' | LanguageCode;
  selectedThreadId: string | null;
  mobileView: 'list' | 'reader';
}

export const INITIAL_INBOX_VIEW_STATE: InboxViewState = {
  searchQuery: '',
  languageFilter: 'all',
  selectedThreadId: null,
  mobileView: 'list',
};

export interface NewDemoMessageDraft {
  text: string;
  threadId: string;
  direction: 'incoming' | 'outgoing';
  language: LanguageCode;
}

interface InboxScreenProps {
  accounts: Account[];
  messages: Message[];
  media: MediaItem[];
  savedMessageIds: string[];
  loadState?: ScreenLoadState;
  errorMessage?: string;
  onRetry?: () => void;
  onToggleSaveMessage: (messageId: string) => void;
  /** Optional controlled state so filters and selection survive tab switches. */
  viewState?: InboxViewState;
  onViewStateChange?: (next: InboxViewState) => void;
  /** Optional Stage 3 rule-based detection state from the Web Worker. */
  detectionResults?: Map<string, MessageDetectionResult>;
  detectionMeta?: {
    runtime: 'web_worker' | 'fallback';
    totalMs: number;
    busy: boolean;
  };
  releasedMessageIds?: Set<string>;
  onToggleReleaseMessage?: (messageId: string) => void;
  onAddDemoMessage?: (draft: NewDemoMessageDraft) => void;
  maskResetEpoch?: number;
  onDetailRevealChange?: (hasRevealed: boolean) => void;
}

interface ThreadSummary {
  threadId: string;
  primaryAccount: Account;
  messages: Message[];
  latestMessage: Message;
  languages: LanguageCode[];
}

export function InboxScreen({
  accounts,
  messages,
  media,
  savedMessageIds,
  loadState = 'ready',
  errorMessage,
  onRetry,
  onToggleSaveMessage,
  viewState,
  onViewStateChange,
  detectionResults,
  detectionMeta,
  releasedMessageIds,
  onToggleReleaseMessage,
  onAddDemoMessage,
  maskResetEpoch = 0,
  onDetailRevealChange,
}: InboxScreenProps) {
  const [localViewState, setLocalViewState] = useState<InboxViewState>(
    INITIAL_INBOX_VIEW_STATE
  );
  const [composerOpen, setComposerOpen] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [draftThreadId, setDraftThreadId] = useState('thr-new-test');
  const [draftDirection, setDraftDirection] = useState<'incoming' | 'outgoing'>(
    'incoming'
  );
  const [draftLanguage, setDraftLanguage] = useState<LanguageCode>('en');
  const activeState = viewState ?? localViewState;

  const readerHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const messageListRef = useRef<HTMLDivElement | null>(null);
  const threadButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  function updateViewState(patch: Partial<InboxViewState>) {
    const next = { ...activeState, ...patch };
    if (onViewStateChange) {
      onViewStateChange(next);
    } else {
      setLocalViewState(next);
    }
  }

  const accountById = useMemo(
    () => new Map(accounts.map((acc) => [acc.id, acc])),
    [accounts]
  );
  const mediaById = useMemo(
    () => new Map(media.map((item) => [item.id, item])),
    [media]
  );
  const savedSet = useMemo(() => new Set(savedMessageIds), [savedMessageIds]);

  const threads = useMemo<ThreadSummary[]>(() => {
    const grouped = new Map<string, Message[]>();
    for (const msg of messages) {
      const existing = grouped.get(msg.threadId);
      if (existing) {
        existing.push(msg);
      } else {
        grouped.set(msg.threadId, [msg]);
      }
    }

    const result: ThreadSummary[] = [];
    for (const [threadId, threadMessages] of grouped) {
      const sorted = [...threadMessages].sort(
        (a, b) => new Date(a.claimedAt).getTime() - new Date(b.claimedAt).getTime()
      );
      const firstIncoming =
        sorted.find((m) => m.direction === 'incoming') ?? sorted[0]!;
      const primaryAccount = accountById.get(firstIncoming.accountId);
      if (!primaryAccount) {
        continue;
      }
      const languages = Array.from(new Set(sorted.map((m) => m.language)));
      result.push({
        threadId,
        primaryAccount,
        messages: sorted,
        latestMessage: sorted[sorted.length - 1]!,
        languages,
      });
    }

    return result.sort(
      (a, b) =>
        new Date(b.latestMessage.claimedAt).getTime() -
        new Date(a.latestMessage.claimedAt).getTime()
    );
  }, [messages, accountById]);

  const filteredThreads = useMemo(() => {
    const query = activeState.searchQuery.trim().toLowerCase();
    return threads.filter((thread) => {
      const matchesLanguage =
        activeState.languageFilter === 'all' ||
        thread.languages.includes(activeState.languageFilter);
      if (!matchesLanguage) {
        return false;
      }
      if (!query) {
        return true;
      }
      const matchesAccount =
        thread.primaryAccount.displayName.toLowerCase().includes(query) ||
        thread.primaryAccount.handle.toLowerCase().includes(query);
      const matchesText = thread.messages.some((m) =>
        m.text.toLowerCase().includes(query)
      );
      return matchesAccount || matchesText;
    });
  }, [threads, activeState.searchQuery, activeState.languageFilter]);

  const activeThread = useMemo(() => {
    if (activeState.selectedThreadId) {
      const found = filteredThreads.find(
        (t) => t.threadId === activeState.selectedThreadId
      );
      if (found) {
        return found;
      }
    }
    return filteredThreads[0] ?? null;
  }, [filteredThreads, activeState.selectedThreadId]);

  const earlyWarning = useMemo(() => {
    if (!detectionResults || !activeThread) {
      return null;
    }
    return compareEarlyWarning(activeThread.messages);
  }, [detectionResults, activeThread]);

  // Opening a thread scrolls only the message list to the newest message,
  // never jumping the whole page.
  useEffect(() => {
    const listEl = messageListRef.current;
    if (!listEl) {
      return;
    }
    listEl.scrollTop = listEl.scrollHeight;
  }, [activeThread?.threadId, activeThread?.messages.length]);

  const hasFilters =
    activeState.searchQuery.trim().length > 0 ||
    activeState.languageFilter !== 'all';

  function handleSelectThread(threadId: string) {
    updateViewState({ selectedThreadId: threadId, mobileView: 'reader' });
    requestAnimationFrame(() => {
      readerHeadingRef.current?.focus();
    });
  }

  function handleBackToThreads() {
    const previousThreadId = activeThread?.threadId;
    updateViewState({ mobileView: 'list' });
    if (previousThreadId) {
      requestAnimationFrame(() => {
        threadButtonRefs.current.get(previousThreadId)?.focus();
      });
    }
  }

  function handleClearFilters() {
    updateViewState({
      searchQuery: '',
      languageFilter: 'all',
    });
  }

  function handleAddMessageSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleaned = draftText.trim();
    if (!cleaned || !onAddDemoMessage) {
      return;
    }
    onAddDemoMessage({
      text: cleaned,
      threadId: draftThreadId,
      direction: draftDirection,
      language: draftLanguage,
    });
    setDraftText('');
    setComposerOpen(false);
  }

  function renderDetectionLine(result: MessageDetectionResult) {
    const msText = formatInferenceMs(result.inferenceMs);
    const categoryText = CATEGORY_LABELS[result.category];

    if (result.action === 'allow') {
      return (
        <p className="message-meta-inline">
          Rule-based:{' '}
          {result.category === 'refusal' ? 'Refusal noted (Allow)' : 'Allow'} ·{' '}
          {msText}
        </p>
      );
    }

    if (result.action === 'warn') {
      return (
        <div
          className="media-placeholder"
          role="note"
          style={{ borderLeft: '3px solid var(--color-warning)' }}
        >
          <p className="media-placeholder-title">
            Rule-based: Warn · {categoryText}
          </p>
          <p className="media-placeholder-meta">
            {result.reason} ({msText})
          </p>
        </div>
      );
    }

    return null;
  }

  return (
    <section aria-labelledby="inbox-heading">
      <div className="screen-header">
        <div>
          <h1 id="inbox-heading">Inbox</h1>
          <p className="screen-subtitle">
            Read incoming conversations calmly and choose what to keep in your case.
          </p>
        </div>
        <span className="sim-note">Simulated environment</span>
      </div>

      {loadState === 'loading' && (
        <div className="state-panel mt-6" role="status" aria-live="polite">
          <p className="mb-4">Loading local messages from this device.</p>
          <div className="loading-line" style={{ width: '65%' }} />
          <div className="loading-line" style={{ width: '90%' }} />
          <div className="loading-line" style={{ width: '50%' }} />
        </div>
      )}

      {loadState === 'error' && (
        <div className="state-panel state-panel-error mt-6" role="alert">
          <h3 className="mb-2">Could not open the inbox</h3>
          <p className="mb-4">
            {errorMessage ??
              'Something interrupted reading the messages. Your saved notes were not changed.'}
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
          <div className="inbox-filters">
            <div className="filter-field filter-field-search">
              <label htmlFor="inbox-search" className="filter-label">
                Search accounts or messages
              </label>
              <input
                id="inbox-search"
                type="search"
                className="field-input"
                value={activeState.searchQuery}
                onChange={(e) =>
                  updateViewState({
                    searchQuery: e.target.value,
                    mobileView: 'list',
                  })
                }
                placeholder="Name, handle, or word"
              />
            </div>

            <div className="filter-field">
              <label htmlFor="inbox-language" className="filter-label">
                Language
              </label>
              <select
                id="inbox-language"
                className="field-select"
                value={activeState.languageFilter}
                onChange={(e) =>
                  updateViewState({
                    languageFilter: e.target.value as 'all' | LanguageCode,
                    mobileView: 'list',
                  })
                }
              >
                <option value="all">All languages</option>
                {(Object.keys(LANGUAGE_LABELS) as LanguageCode[]).map((code) => (
                  <option key={code} value={code}>
                    {LANGUAGE_LABELS[code]}
                  </option>
                ))}
              </select>
            </div>

            {hasFilters && (
              <button
                type="button"
                className="btn btn-text btn-sm"
                onClick={handleClearFilters}
              >
                Clear filters
              </button>
            )}

            {onAddDemoMessage && (
              <button
                type="button"
                className={
                  composerOpen ? 'btn btn-quiet btn-sm' : 'btn btn-primary btn-sm'
                }
                aria-expanded={composerOpen}
                onClick={() => setComposerOpen((open) => !open)}
              >
                {composerOpen ? 'Close message checker' : 'Check a new message'}
              </button>
            )}
          </div>

          {onAddDemoMessage && composerOpen && (
            <form
              className="state-panel mt-4"
              onSubmit={handleAddMessageSubmit}
              aria-label="Add and check a message"
            >
              <h3 className="mb-2">Check a new message (Rule-based)</h3>
              <p className="media-placeholder-meta mb-3">
                Type or paste a message into this demo inbox to check it on
                device right away. Nothing leaves your device, and it is not
                saved to Case or Evidence unless you choose Save to case.
              </p>

              <div className="filter-field mb-3">
                <label htmlFor="checker-text" className="filter-label">
                  Message text
                </label>
                <textarea
                  id="checker-text"
                  className="field-input"
                  rows={3}
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  placeholder="Type or paste a message in English, Hindi, Hinglish, or Telugu"
                  required
                />
              </div>

              <div className="inbox-filters mb-3">
                <div className="filter-field">
                  <label htmlFor="checker-thread" className="filter-label">
                    Conversation
                  </label>
                  <select
                    id="checker-thread"
                    className="field-select"
                    value={draftThreadId}
                    onChange={(e) => setDraftThreadId(e.target.value)}
                  >
                    <option value="thr-new-test">New test sender</option>
                    {threads.map((thread) => (
                      <option key={thread.threadId} value={thread.threadId}>
                        {thread.primaryAccount.displayName} (
                        {thread.primaryAccount.handle})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="filter-field">
                  <label htmlFor="checker-direction" className="filter-label">
                    Direction
                  </label>
                  <select
                    id="checker-direction"
                    className="field-select"
                    value={draftDirection}
                    onChange={(e) =>
                      setDraftDirection(
                        e.target.value as 'incoming' | 'outgoing'
                      )
                    }
                  >
                    <option value="incoming">Incoming message</option>
                    <option value="outgoing">Your reply</option>
                  </select>
                </div>

                <div className="filter-field">
                  <label htmlFor="checker-language" className="filter-label">
                    Language
                  </label>
                  <select
                    id="checker-language"
                    className="field-select"
                    value={draftLanguage}
                    onChange={(e) =>
                      setDraftLanguage(e.target.value as LanguageCode)
                    }
                  >
                    {(Object.keys(LANGUAGE_LABELS) as LanguageCode[]).map(
                      (code) => (
                        <option key={code} value={code}>
                          {LANGUAGE_LABELS[code]}
                        </option>
                      )
                    )}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={draftText.trim().length === 0}
                >
                  Add and check
                </button>
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
                  onClick={() => {
                    setDraftText('');
                    setComposerOpen(false);
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {messages.length === 0 ? (
            <div className="state-panel mt-6">
              <h3 className="mb-2">No messages in this inbox</h3>
              <p style={{ color: 'var(--color-muted)' }}>
                When messages are loaded on this device, conversations will appear
                here. Nothing leaves your device.
              </p>
            </div>
          ) : filteredThreads.length === 0 ? (
            <div className="state-panel mt-6">
              <h3 className="mb-2">No matching threads</h3>
              <p className="mb-4" style={{ color: 'var(--color-muted)' }}>
                Try a different word or switch the language filter back to all
                languages.
              </p>
              <button
                type="button"
                className="btn"
                onClick={handleClearFilters}
              >
                Show all threads
              </button>
            </div>
          ) : (
            <div
              className="inbox-split"
              data-mobile-view={activeState.mobileView}
            >
              <div className="inbox-list-col">
                <p className="inbox-list-meta">
                  {filteredThreads.length}{' '}
                  {filteredThreads.length === 1 ? 'thread' : 'threads'}
                </p>

                <ul
                  className="thread-list inbox3d-list"
                  aria-label="Message threads"
                >
                  {filteredThreads.map((thread) => {
                    const isSelected = activeThread?.threadId === thread.threadId;
                    const savedCount = thread.messages.filter((m) =>
                      savedSet.has(m.id)
                    ).length;
                    const heldCount = detectionResults
                      ? thread.messages.filter(
                          (m) => detectionResults.get(m.id)?.action === 'hold'
                        ).length
                      : 0;
                    const warnCount = detectionResults
                      ? thread.messages.filter(
                          (m) => detectionResults.get(m.id)?.action === 'warn'
                        ).length
                      : 0;

                    return (
                      <li
                        key={thread.threadId}
                        className="thread-item inbox3d-item"
                      >
                        <button
                          ref={(node) => {
                            if (node) {
                              threadButtonRefs.current.set(thread.threadId, node);
                            } else {
                              threadButtonRefs.current.delete(thread.threadId);
                            }
                          }}
                          type="button"
                          className="thread-btn inbox3d-thread"
                          aria-pressed={isSelected}
                          onClick={() => handleSelectThread(thread.threadId)}
                        >
                          <div className="thread-row-top">
                            <span className="thread-sender">
                              {thread.primaryAccount.displayName}
                            </span>
                            <span className="thread-time">
                              {formatShortTime(thread.latestMessage.claimedAt)}
                            </span>
                          </div>

                          <div className="thread-subline">
                            {thread.primaryAccount.handle} ·{' '}
                            {thread.messages.length}{' '}
                            {thread.messages.length === 1
                              ? 'message'
                              : 'messages'}
                          </div>

                          <p
                            className={`thread-preview ${scriptClassForLanguage(
                              thread.latestMessage.language
                            )}`}
                            lang={htmlLangForLanguage(
                              thread.latestMessage.language
                            )}
                          >
                            {detectionResults?.get(thread.latestMessage.id)
                              ?.action === 'hold' &&
                            !releasedMessageIds?.has(thread.latestMessage.id)
                              ? 'Held in Protected View (Rule-based).'
                              : maskPrivateDetails(thread.latestMessage.text)}
                          </p>

                          {(savedCount > 0 ||
                            heldCount > 0 ||
                            warnCount > 0) && (
                            <div className="thread-saved-note">
                              {[
                                savedCount > 0
                                  ? `${savedCount} saved to case`
                                  : null,
                                heldCount > 0 ? `${heldCount} held` : null,
                                warnCount > 0 ? `${warnCount} warn` : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>

              {activeThread && (
                <div
                  className="inbox-reader-col inbox3d-reader-shell"
                  aria-label="Selected thread"
                >
                  <div className="mobile-back-row">
                    <button
                      type="button"
                      className="btn btn-quiet btn-sm"
                      onClick={handleBackToThreads}
                    >
                      Back to threads
                    </button>
                  </div>

                  <div className="reader-header">
                    <h3 ref={readerHeadingRef} tabIndex={-1}>
                      {activeThread.primaryAccount.displayName}
                    </h3>
                    <p className="reader-subline">
                      {activeThread.primaryAccount.handle} ·{' '}
                      {activeThread.primaryAccount.contextNote}
                    </p>
                    <p className="reader-analysis-note">
                      {detectionResults
                        ? detectionMeta?.busy
                          ? 'Running rule-based check on device...'
                          : 'Rule-based check active. Results are signals, not proof.'
                        : 'Messages have not been analysed yet.'}
                    </p>
                    {detectionResults && detectionMeta && (
                      <details className="mt-2">
                        <summary className="message-meta-inline">
                          Detection timing (Rule-based ·{' '}
                          {formatInferenceMs(detectionMeta.totalMs)} total)
                        </summary>
                        <div className="media-placeholder mt-2">
                          <p className="media-placeholder-meta">
                            Runtime:{' '}
                            {detectionMeta.runtime === 'web_worker'
                              ? 'Web Worker (off main thread)'
                              : 'Local fallback (no Worker API)'}
                          </p>
                          <p className="media-placeholder-meta">
                            {activeThread.messages
                              .map((m) => {
                                const res = detectionResults.get(m.id);
                                return res
                                  ? `${m.id}: ${res.action} (${formatInferenceMs(res.inferenceMs)})`
                                  : `${m.id}: pending`;
                              })
                              .join(' · ')}
                          </p>
                        </div>
                      </details>
                    )}
                    {detectionResults && earlyWarning && (
                      <details className="mt-2">
                        <summary className="message-meta-inline">
                          Early warning comparison (Rule-based)
                        </summary>
                        <div className="media-placeholder mt-2">
                          <p className="media-placeholder-meta">
                            Single-message check first reacted:{' '}
                            {earlyWarning.firstSingleReaction
                              ? `${earlyWarning.firstSingleReaction.displayLabel} (${earlyWarning.firstSingleReaction.action} · ${CATEGORY_LABELS[earlyWarning.firstSingleReaction.category]})`
                              : 'No warning'}
                          </p>
                          <p className="media-placeholder-meta">
                            Build-up detection first warned:{' '}
                            {earlyWarning.firstBuildUpWarning
                              ? `${earlyWarning.firstBuildUpWarning.displayLabel} (${earlyWarning.firstBuildUpWarning.action} · ${CATEGORY_LABELS[earlyWarning.firstBuildUpWarning.category]})`
                              : 'No warning'}
                          </p>
                          <p className="media-placeholder-meta">
                            First Hold (single-message check):{' '}
                            {earlyWarning.firstSingleHold
                              ? `${earlyWarning.firstSingleHold.displayLabel} (${CATEGORY_LABELS[earlyWarning.firstSingleHold.category]})`
                              : 'None'}
                          </p>
                          <p className="media-placeholder-meta">
                            First Hold (build-up detection):{' '}
                            {earlyWarning.firstBuildUpHold
                              ? `${earlyWarning.firstBuildUpHold.displayLabel} (${CATEGORY_LABELS[earlyWarning.firstBuildUpHold.category]})`
                              : 'None'}
                          </p>
                          <p className="media-placeholder-meta">
                            {earlyWarning.summary}
                          </p>
                          <p className="media-placeholder-meta">
                            {earlyWarning.rows
                              .map(
                                (row) =>
                                  `${row.displayLabel}: single ${row.singleAction} → build-up ${row.buildUpAction}`
                              )
                              .join(' · ')}
                          </p>
                        </div>
                      </details>
                    )}
                  </div>

                  <div
                    ref={messageListRef}
                    key={activeThread.threadId}
                    className="inbox3d-message-list"
                    style={{
                      maxHeight: '62vh',
                      overflowY: 'auto',
                      paddingRight: '6px',
                    }}
                  >
                    {activeThread.messages.map((msg, msgIndex) => {
                      const sender = accountById.get(msg.accountId);
                      const isSaved = savedSet.has(msg.id);
                      const attachedMedia = msg.mediaIds
                        .map((id) => mediaById.get(id))
                        .filter((item): item is MediaItem => Boolean(item));
                      const staggerStyle = {
                        '--inbox3d-index': Math.min(msgIndex, 8),
                      } as CSSProperties;
                      const detection = detectionResults?.get(msg.id);
                      const isHeld = detection?.action === 'hold';
                      const isReleased = releasedMessageIds?.has(msg.id) ?? false;
                      const isProtected = Boolean(isHeld && !isReleased);

                      return (
                        <article
                          key={msg.id}
                          style={staggerStyle}
                          className={`message-entry inbox3d-message ${
                            msg.direction === 'outgoing'
                              ? 'message-outgoing inbox3d-message-outgoing'
                              : ''
                          }`}
                        >
                          <div className="message-header">
                            <span className="message-sender">
                              {sender?.displayName ?? msg.accountId}{' '}
                              <span className="message-handle">
                                {sender?.handle ?? msg.accountId}
                              </span>
                            </span>
                            <span className="message-claimed-time">
                              Claimed: {formatFullTime(msg.claimedAt)}
                            </span>
                          </div>

                          {isProtected && detection ? (
                            <ProtectedMessageGate
                              detection={detection}
                              onConfirmRelease={() =>
                                onToggleReleaseMessage?.(msg.id)
                              }
                            />
                          ) : (
                            <>
                              {detection && isHeld && isReleased && (
                                <div
                                  className="media-placeholder"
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
                                          onToggleReleaseMessage(msg.id)
                                        }
                                      >
                                        Hide again
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )}

                              {detection && !isHeld && renderDetectionLine(detection)}

                              <MaskedMessageText
                                text={msg.text}
                                resetEpoch={maskResetEpoch}
                                onRevealChange={onDetailRevealChange}
                                className={`message-body ${scriptClassForLanguage(
                                  msg.language
                                )}`}
                                lang={htmlLangForLanguage(msg.language)}
                              />

                              {attachedMedia.map((item) => (
                                <AttachmentCard
                                  key={item.id}
                                  item={item}
                                  resetEpoch={maskResetEpoch}
                                />
                              ))}
                            </>
                          )}

                          <div className="message-footer">
                            <span className="message-meta-inline">
                              {LANGUAGE_LABELS[msg.language]} · Imported:{' '}
                              {formatShortTime(msg.importedAt)}
                            </span>

                            <button
                              type="button"
                              className={
                                isSaved ? 'btn btn-text btn-sm' : 'btn btn-primary btn-sm'
                              }
                              onClick={() => onToggleSaveMessage(msg.id)}
                            >
                              {isSaved ? 'Remove from case' : 'Save to case'}
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
