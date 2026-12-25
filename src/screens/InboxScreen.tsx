import { useMemo, useRef, useState, type CSSProperties } from 'react';
import '../styles/inbox3d.css';
import {
  LANGUAGE_LABELS,
  type Account,
  type LanguageCode,
  type MediaItem,
  type Message,
} from '../types/domain';
import {
  formatBytes,
  formatFullTime,
  formatShortTime,
  htmlLangForLanguage,
  scriptClassForLanguage,
} from '../utils/format';
import { ImageIcon } from '../components/Icons';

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
}: InboxScreenProps) {
  const [localViewState, setLocalViewState] = useState<InboxViewState>(
    INITIAL_INBOX_VIEW_STATE
  );
  const activeState = viewState ?? localViewState;

  const readerHeadingRef = useRef<HTMLHeadingElement | null>(null);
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
          </div>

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
                            {thread.latestMessage.text}
                          </p>

                          {savedCount > 0 && (
                            <div className="thread-saved-note">
                              {savedCount} saved to case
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
                      Messages have not been analysed yet.
                    </p>
                  </div>

                  <div
                    key={activeThread.threadId}
                    className="inbox3d-message-list"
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

                          <p
                            className={`message-body ${scriptClassForLanguage(
                              msg.language
                            )}`}
                            lang={htmlLangForLanguage(msg.language)}
                          >
                            {msg.text}
                          </p>

                          {attachedMedia.map((item) => (
                            <div key={item.id} className="media-placeholder">
                              <div className="media-placeholder-title">
                                <ImageIcon size={16} />
                                <span>{item.placeholderLabel}</span>
                              </div>
                              <p className="media-placeholder-meta">
                                {item.fileName} · {item.width} × {item.height} ·{' '}
                                {formatBytes(item.sizeBytes)}
                              </p>
                              <p className="media-placeholder-meta">
                                {item.description}
                              </p>
                            </div>
                          ))}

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
