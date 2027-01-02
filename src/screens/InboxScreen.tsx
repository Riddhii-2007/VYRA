import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import '../styles/inbox3d.css';
import {
  AttachmentCard,
  type LiveImagePreviewState,
} from '../components/AttachmentCard';
import {
  CATEGORY_LABELS,
  formatInferenceMs,
  type MessageDetectionResult,
} from '../detection/types';
import { compareEarlyWarning } from '../detection/earlyWarning';
import { maskPrivateDetails } from '../detection/privateDetails';
import { VyraLoader } from '../components/VyraLoader';
import {
  OnDeviceAiControl,
  type OnDeviceAiControlProps,
} from '../components/OnDeviceAiControl';
import { MaskedMessageText } from '../components/MaskedMessageText';
import { ProtectedMessageGate } from '../components/ProtectedMessageGate';
import type { AccountLink } from '../linking/types';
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

import type { TelegramImageAttachmentMeta } from '../services/telegramClient';

export interface TelegramInboxControls {
  token: string;
  onTokenChange: (next: string) => void;
  connected: boolean;
  busy: boolean;
  error: string | null;
  joinLink: string | null;
  botUsername: string | null;
  liveCount: number;
  onConnect: () => void;
  onDisconnect: () => void;
  onRefresh: () => void;
  mediaMeta?: Record<string, TelegramImageAttachmentMeta>;
  mediaPreviews?: Record<string, LiveImagePreviewState>;
  importedMediaIds?: Set<string>;
  fingerprintOnlyMediaIds?: Set<string>;
  importingMediaId?: string | null;
  importErrors?: Record<string, string>;
  onLoadImagePreview?: (mediaId: string) => void;
  onImportImageToCase?: (mediaId: string) => void;
}

export interface ChatImportInboxControls {
  busy: boolean;
  error: string | null;
  statusMessage: string | null;
  importedCount: number;
  warnings: string[];
  onImportFile: (file: File, selfSenderName?: string) => Promise<void>;
  onSaveImportedToCase: () => void;
  onClearImported: () => void;
}

export interface InboxLeadControls {
  leads: AccountLink[];
  activeCaseTitle: string;
  onAddLeadToActiveCase: (lead: AccountLink) => void;
  onCreateCaseFromLead: (lead: AccountLink, title: string) => void;
  onDismissLead: (leadId: string) => void;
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
  telegram?: TelegramInboxControls;
  chatImport?: ChatImportInboxControls;
  possibleConnections?: InboxLeadControls;
  onDeviceAi?: OnDeviceAiControlProps;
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
  telegram,
  chatImport,
  possibleConnections,
  onDeviceAi,
}: InboxScreenProps) {
  const [localViewState, setLocalViewState] = useState<InboxViewState>(
    INITIAL_INBOX_VIEW_STATE
  );
  const [composerOpen, setComposerOpen] = useState(false);
  const [telegramPanelOpen, setTelegramPanelOpen] = useState(false);
  const [chatImportOpen, setChatImportOpen] = useState(false);
  const [chatSelfName, setChatSelfName] = useState('');
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const [revealedLeadKeys, setRevealedLeadKeys] = useState<Set<string>>(
    () => new Set()
  );
  const [confirmingLeadKey, setConfirmingLeadKey] = useState<string | null>(
    null
  );
  const [confirmAction, setConfirmAction] = useState<{
    leadId: string;
    kind: 'add_active' | 'create_case';
    title: string;
  } | null>(null);
  const cancelConfirmBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setRevealedLeadKeys(new Set());
    setConfirmingLeadKey(null);
    setConfirmAction(null);
  }, [maskResetEpoch]);

  useEffect(() => {
    if (confirmAction) {
      cancelConfirmBtnRef.current?.focus();
    }
    // Only focus Cancel when opening or switching confirmation mode, never while typing title.
  }, [confirmAction?.leadId, confirmAction?.kind]);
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

  const simulatedThreads = useMemo(
    () =>
      threads.filter(
        (thread) =>
          !thread.threadId.startsWith('thr-tg-') &&
          !thread.threadId.startsWith('thr-imp-') &&
          thread.messages.every((m) => m.isSimulated)
      ),
    [threads]
  );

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
    const targetThreadId =
      draftThreadId === 'thr-new-test' ||
      simulatedThreads.some((t) => t.threadId === draftThreadId)
        ? draftThreadId
        : null;
    if (!targetThreadId) {
      return;
    }
    onAddDemoMessage({
      text: cleaned,
      threadId: targetThreadId,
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
        <VyraLoader
          variant="inline"
          label="Loading local messages from this device."
          lines={['65%', '90%', '50%']}
        />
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

            {telegram && (
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                aria-expanded={telegramPanelOpen}
                onClick={() => setTelegramPanelOpen((open) => !open)}
              >
                {telegram.connected
                  ? 'Live Telegram (connected)'
                  : 'Live Telegram (test bot)'}
              </button>
            )}

            {chatImport && (
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                aria-expanded={chatImportOpen}
                onClick={() => setChatImportOpen((open) => !open)}
              >
                {chatImport.importedCount > 0
                  ? `Import chat (${chatImport.importedCount} loaded)`
                  : 'Import chat (.txt/.zip)'}
              </button>
            )}

            {possibleConnections && (
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                aria-expanded={connectionsOpen}
                onClick={() => setConnectionsOpen((open) => !open)}
              >
                {possibleConnections.leads.length > 0
                  ? `Possible connections (Leads only) (${possibleConnections.leads.length})`
                  : 'Possible connections (Leads only)'}
              </button>
            )}
          </div>

          {onDeviceAi && (
            <div className="mt-3">
              <OnDeviceAiControl {...onDeviceAi} />
            </div>
          )}

          {possibleConnections && connectionsOpen && (
            <section
              className="state-panel mt-4"
              aria-label="Possible connections (Leads only)"
            >
              <h3 className="mb-2">Possible connections (Leads only)</h3>
              <p className="media-placeholder-meta mb-3">
                Leads only, not proof that separate accounts belong to the same
                person or are coordinated. Live Telegram messages and Simulated
                demo messages are never mixed, and ordinary Allow conversations
                are never saved automatically.
              </p>

              {possibleConnections.leads.length === 0 ? (
                <p className="thread-subline">
                  No possible cross-account leads right now.
                </p>
              ) : (
                <ul className="case-plain-list">
                  {possibleConnections.leads.map((lead) => {
                    const accA = accountById.get(lead.accountIds[0]);
                    const accB = accountById.get(lead.accountIds[1]);
                    const labelA = accA
                      ? `${accA.displayName} (${accA.handle})`
                      : lead.accountIds[0];
                    const labelB = accB
                      ? `${accB.displayName} (${accB.handle})`
                      : lead.accountIds[1];
                    const strengthLabel =
                      lead.strength === 'strong'
                        ? 'Strong lead'
                        : lead.strength === 'moderate'
                          ? 'Moderate lead'
                          : 'Weak lead';
                    const isLiveLead =
                      accA?.sourceLabel === 'Live (test bot)' ||
                      accB?.sourceLabel === 'Live (test bot)';
                    const sourceBadge = isLiveLead
                      ? 'Live (test bot)'
                      : 'Simulated';
                    const isConfirmingThisLead =
                      confirmAction?.leadId === lead.id;

                    return (
                      <li key={lead.id} className="media-placeholder mb-3">
                        <div className="mb-1" style={{ fontWeight: 700 }}>
                          {labelA} · {labelB} — {strengthLabel} ({sourceBadge})
                        </div>
                        <p className="thread-subline mb-2">
                          {lead.messageIds.length}{' '}
                          {lead.messageIds.length === 1 ? 'message' : 'messages'}{' '}
                          involved. Nothing is saved or merged unless you confirm
                          below.
                        </p>

                        <ul className="thread-subline mb-3">
                          {lead.reasons.map((reason, idx) => {
                            const reasonKey = `${lead.id}-${reason.type}-${idx}`;
                            const isRevealed = revealedLeadKeys.has(reasonKey);
                            const isConfirmingQuote =
                              confirmingLeadKey === reasonKey;

                            if (reason.isHidden && reason.hiddenDetail) {
                              return (
                                <li key={reasonKey} className="mb-1">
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
                                          setRevealedLeadKeys((prev) => {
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
                                      {!isConfirmingQuote ? (
                                        <button
                                          type="button"
                                          className="btn btn-quiet btn-sm"
                                          onClick={() =>
                                            setConfirmingLeadKey(reasonKey)
                                          }
                                        >
                                          Show quote
                                        </button>
                                      ) : (
                                        <span
                                          role="group"
                                          aria-label="Confirm showing hidden lead quote"
                                        >
                                          <button
                                            type="button"
                                            autoFocus
                                            className="btn btn-primary btn-sm"
                                            onClick={() =>
                                              setConfirmingLeadKey(null)
                                            }
                                          >
                                            Keep hidden
                                          </button>{' '}
                                          <button
                                            type="button"
                                            className="btn btn-quiet btn-sm"
                                            onClick={() => {
                                              setConfirmingLeadKey(null);
                                              setRevealedLeadKeys((prev) => {
                                                const next = new Set(prev);
                                                next.add(reasonKey);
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
                                </li>
                              );
                            }

                            return (
                              <li key={reasonKey} className="mb-1">
                                <strong>{reason.label}:</strong> {reason.detail}
                              </li>
                            );
                          })}
                        </ul>

                        {!isConfirmingThisLead ? (
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() =>
                                setConfirmAction({
                                  leadId: lead.id,
                                  kind: 'add_active',
                                  title: '',
                                })
                              }
                            >
                              Add to active case
                            </button>
                            <button
                              type="button"
                              className="btn btn-quiet btn-sm"
                              onClick={() =>
                                setConfirmAction({
                                  leadId: lead.id,
                                  kind: 'create_case',
                                  title: isLiveLead
                                    ? `Live Telegram lead (${accA?.handle ?? lead.accountIds[0]}, ${accB?.handle ?? lead.accountIds[1]})`
                                    : `Linked lead (${accA?.handle ?? lead.accountIds[0]}, ${accB?.handle ?? lead.accountIds[1]})`,
                                })
                              }
                            >
                              Create new case
                            </button>
                            <button
                              type="button"
                              className="btn btn-quiet btn-sm"
                              onClick={() =>
                                possibleConnections.onDismissLead(lead.id)
                              }
                            >
                              Dismiss
                            </button>
                          </div>
                        ) : confirmAction.kind === 'add_active' ? (
                          <div
                            className="media-placeholder"
                            role="group"
                            aria-label="Confirm adding lead to active case"
                          >
                            <p className="thread-subline mb-2">
                              Add {lead.messageIds.length}{' '}
                              {lead.messageIds.length === 1
                                ? 'message'
                                : 'messages'}{' '}
                              from this lead to &ldquo;
                              {possibleConnections.activeCaseTitle}&rdquo;? Only
                              these messages will be saved and encrypted (no
                              silent account merge).
                            </p>
                            <div className="flex flex-wrap gap-2">
                              <button
                                ref={cancelConfirmBtnRef}
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => setConfirmAction(null)}
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                className="btn btn-quiet btn-sm"
                                onClick={() => {
                                  setConfirmAction(null);
                                  possibleConnections.onAddLeadToActiveCase(
                                    lead
                                  );
                                }}
                              >
                                Confirm add to case
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div
                            className="media-placeholder"
                            role="group"
                            aria-label="Confirm creating new case from lead"
                          >
                            <p className="thread-subline mb-2">
                              Create a separate new case with{' '}
                              {lead.messageIds.length}{' '}
                              {lead.messageIds.length === 1
                                ? 'message'
                                : 'messages'}{' '}
                              from this lead? Existing cases will not be changed
                              or merged.
                            </p>
                            <div className="filter-field mb-2">
                              <label
                                htmlFor={`new-case-title-${lead.id}`}
                                className="filter-label"
                              >
                                New case title
                              </label>
                              <input
                                id={`new-case-title-${lead.id}`}
                                type="text"
                                className="field-input"
                                value={confirmAction.title}
                                onChange={(e) =>
                                  setConfirmAction((prev) =>
                                    prev
                                      ? { ...prev, title: e.target.value }
                                      : null
                                  )
                                }
                              />
                            </div>
                            <div className="flex flex-wrap gap-2">
                              <button
                                ref={cancelConfirmBtnRef}
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => setConfirmAction(null)}
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                className="btn btn-quiet btn-sm"
                                disabled={!confirmAction.title.trim()}
                                onClick={() => {
                                  const chosenTitle =
                                    confirmAction.title.trim();
                                  setConfirmAction(null);
                                  possibleConnections.onCreateCaseFromLead(
                                    lead,
                                    chosenTitle
                                  );
                                }}
                              >
                                Confirm create case
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          {telegram && telegramPanelOpen && (
            <div
              className="state-panel mt-4"
              aria-label="Live Telegram test-bot relay"
            >
              <h3 className="mb-2">Live Telegram (test bot)</h3>
              <p className="media-placeholder-meta mb-2">
                This read-only test bot receives incoming messages only. It
                cannot see your own replies on Telegram, including messages
                asking someone to stop or expressing discomfort. Therefore,
                post-refusal warnings and discomfort-based checks do not run
                automatically for Telegram conversations.{' '}
                <strong>Hold hides a message inside VYRA only, not in Telegram.</strong>
              </p>
              <p className="thread-subline mb-2">
                Read-only long polling for text messages and JPEG, PNG, or WebP
                image attachments (no auto-download) on 127.0.0.1:8002.
                Without the local relay token, no live messages are shown.
              </p>

              <div className="filter-field mb-3">
                <label htmlFor="tg-relay-token" className="filter-label">
                  Local relay token
                </label>
                <input
                  id="tg-relay-token"
                  type="password"
                  autoComplete="off"
                  className="field-input"
                  value={telegram.token}
                  onChange={(e) => telegram.onTokenChange(e.target.value)}
                  placeholder="Paste token printed when telegram_relay.py started"
                />
                <p className="thread-subline mt-1">
                  Kept in memory only; cleared on Quick hide or auto-lock. Start:{' '}
                  <code>
                    backend\.venv\Scripts\uvicorn telegram_relay:get_default_app --factory --app-dir backend --host 127.0.0.1 --port 8002
                  </code>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 mb-2">
                {!telegram.connected ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={telegram.busy || !telegram.token.trim()}
                    onClick={telegram.onConnect}
                  >
                    {telegram.busy ? 'Connecting...' : 'Connect'}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={telegram.busy}
                      onClick={telegram.onRefresh}
                    >
                      {telegram.busy ? 'Checking...' : 'Check now'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-quiet btn-sm"
                      onClick={telegram.onDisconnect}
                    >
                      Disconnect
                    </button>
                  </>
                )}
                {telegram.connected && (
                  <span className="thread-subline">
                    Live (test bot) · {telegram.liveCount}{' '}
                    {telegram.liveCount === 1 ? 'message' : 'messages'} received
                  </span>
                )}
              </div>

              {telegram.connected && telegram.joinLink && (
                <div className="media-placeholder mt-2" role="status">
                  <p className="media-placeholder-title">Join link (private chat only)</p>
                  <p className="media-placeholder-meta">
                    <a
                      href={telegram.joinLink}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {telegram.joinLink}
                    </a>
                  </p>
                  <p className="thread-subline mt-1">
                    Send /start with this code in a private chat to join until
                    the relay stops. Group chats, wrong codes, and /start
                    messages are dropped.
                  </p>
                </div>
              )}

              {telegram.error && (
                <p
                  className="media-placeholder-meta mt-2"
                  role="alert"
                  style={{ color: 'var(--color-danger)' }}
                >
                  {telegram.error}
                </p>
              )}
            </div>
          )}

          {chatImport && chatImportOpen && (
            <div
              className="state-panel mt-4"
              role="region"
              aria-label="Import WhatsApp chat export"
            >
              <h3 className="mb-2">Import chat export (.txt or .zip)</h3>
              <p className="media-placeholder-meta mb-3">
                Processed locally on this device only. Nothing is uploaded.
                Embedded media files inside .zip exports are never auto-opened
                or auto-uploaded. Provenance is recorded as Imported from relay
                or export (IMPORTED_EXPORT), which is not proof of authenticity.
              </p>

              <div className="inbox-filters mb-3">
                <div className="filter-field">
                  <label htmlFor="chat-import-self" className="filter-label">
                    Your name in chat (optional, marks outgoing replies)
                  </label>
                  <input
                    id="chat-import-self"
                    type="text"
                    className="field-input"
                    value={chatSelfName}
                    onChange={(e) => setChatSelfName(e.target.value)}
                    placeholder="e.g. Meera"
                  />
                </div>
                <div className="filter-field">
                  <label htmlFor="chat-import-file" className="filter-label">
                    Chat export file (.txt or .zip)
                  </label>
                  <input
                    id="chat-import-file"
                    type="file"
                    accept=".txt,.zip,text/plain,application/zip"
                    disabled={chatImport.busy}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      void chatImport.onImportFile(
                        file,
                        chatSelfName.trim() || undefined
                      );
                      e.target.value = '';
                    }}
                  />
                </div>
              </div>

              {chatImport.statusMessage && (
                <p
                  className="media-placeholder-meta mb-2"
                  role="status"
                  style={{ color: 'var(--text)' }}
                >
                  {chatImport.statusMessage}
                </p>
              )}

              {chatImport.warnings.length > 0 && (
                <ul className="case-plain-list mb-2">
                  {chatImport.warnings.map((w, idx) => (
                    <li
                      key={`imp-warn-${idx}`}
                      className="media-placeholder-meta"
                    >
                      {w}
                    </li>
                  ))}
                </ul>
              )}

              {chatImport.error && (
                <p
                  className="media-placeholder-meta mb-2"
                  role="alert"
                  style={{ color: 'var(--color-danger)' }}
                >
                  {chatImport.error}
                </p>
              )}

              {chatImport.importedCount > 0 && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={chatImport.onSaveImportedToCase}
                  >
                    Save imported messages to case
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet btn-sm"
                    onClick={chatImport.onClearImported}
                  >
                    Clear unsaved import
                  </button>
                </div>
              )}
            </div>
          )}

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
                    {simulatedThreads.map((thread) => (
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
                            {thread.primaryAccount.sourceLabel
                              ? `${thread.primaryAccount.sourceLabel} · `
                              : ''}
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
                              : thread.latestMessage.text.trim().length > 0
                                ? maskPrivateDetails(thread.latestMessage.text)
                                : thread.latestMessage.mediaIds.length > 0
                                  ? 'Image attachment'
                                  : ''}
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
                              {msg.sourceLabel ? (
                                <span className="message-handle">
                                  {' '}· {msg.sourceLabel}
                                </span>
                              ) : null}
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
                              {detection?.aiSignal &&
                                detection.aiSignal.status !== 'unavailable' &&
                                !isHeld && (
                                  <p
                                    className="message-meta-inline"
                                    style={{
                                      margin: '4px 0 6px',
                                      color: 'var(--muted)',
                                      fontSize: '12px',
                                    }}
                                  >
                                    On-device AI ({detection.aiSignal.runtime.toUpperCase()}
                                    {' · '}
                                    {detection.aiSignal.status === 'possible_signal'
                                      ? 'possible lead'
                                      : detection.aiSignal.status === 'no_sign'
                                        ? 'no sign'
                                        : 'inconclusive'}
                                    ): {detection.aiCooperation?.summary ?? detection.aiSignal.explanation}
                                  </p>
                                )}

                              {msg.text.trim().length > 0 && (
                                <MaskedMessageText
                                  text={msg.text}
                                  resetEpoch={maskResetEpoch}
                                  onRevealChange={onDetailRevealChange}
                                  className={`message-body ${scriptClassForLanguage(
                                    msg.language
                                  )}`}
                                  lang={htmlLangForLanguage(msg.language)}
                                />
                              )}

                              {attachedMedia.map((item) => {
                                const tgMeta = telegram?.mediaMeta?.[item.id];
                                const liveImage =
                                  tgMeta &&
                                  telegram?.onLoadImagePreview &&
                                  telegram?.onImportImageToCase
                                    ? {
                                        availability: tgMeta.status,
                                        reason: tgMeta.reason,
                                        preview:
                                          telegram.mediaPreviews?.[item.id] ?? {
                                            status: 'idle' as const,
                                          },
                                        isImported:
                                          telegram.importedMediaIds?.has(
                                            item.id
                                          ) ?? false,
                                        fingerprintOnly:
                                          telegram.fingerprintOnlyMediaIds?.has(
                                            item.id
                                          ) ?? false,
                                        isImporting:
                                          telegram.importingMediaId === item.id,
                                        importError:
                                          telegram.importErrors?.[item.id] ??
                                          null,
                                        onLoadPreview: () =>
                                          telegram.onLoadImagePreview!(item.id),
                                        onImportToCase: () =>
                                          telegram.onImportImageToCase!(item.id),
                                      }
                                    : undefined;
                                return (
                                  <AttachmentCard
                                    key={item.id}
                                    item={item}
                                    resetEpoch={maskResetEpoch}
                                    liveImage={liveImage}
                                  />
                                );
                              })}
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
