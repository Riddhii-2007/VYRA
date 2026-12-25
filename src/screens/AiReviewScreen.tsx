import { useEffect, useMemo, useRef, useState } from 'react';
import { requestAiCaseReview } from '../ai/aiReviewClient';
import { verifyAiClaims } from '../ai/claimVerifier';
import {
  buildRedactedCasePayload,
  parseExtraWordsInput,
} from '../ai/redactor';
import type { VerifiedAiClaim } from '../ai/types';
import type { MessageDetectionResult } from '../detection/types';
import type { Account, Incident, Message } from '../types/domain';

interface AiReviewScreenProps {
  incident: Incident;
  accounts: Account[];
  messages: Message[];
  detectionResults: Map<string, MessageDetectionResult>;
  localToken: string;
  onLocalTokenChange: (next: string) => void;
  resetEpoch: number;
  onBackToCase: () => void;
}

const STARTUP_COMMAND =
  'backend\\.venv\\Scripts\\uvicorn ai_review:get_default_app --factory --app-dir backend --host 127.0.0.1 --port 8001';

export function AiReviewScreen({
  incident,
  accounts,
  messages,
  detectionResults,
  localToken,
  onLocalTokenChange,
  resetEpoch,
  onBackToCase,
}: AiReviewScreenProps) {
  const [extraWordsInput, setExtraWordsInput] = useState('');
  const [includeHeldMessages, setIncludeHeldMessages] = useState(false);
  const [confirmHeldInclude, setConfirmHeldInclude] = useState(false);
  const [consentChecked, setConsentChecked] = useState(false);
  const [consentedPreview, setConsentedPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [claims, setClaims] = useState<VerifiedAiClaim[] | null>(null);
  const [droppedCount, setDroppedCount] = useState(0);
  const [droppedReasons, setDroppedReasons] = useState<string[]>([]);
  const [modelUsed, setModelUsed] = useState<string | null>(null);

  const keepHiddenBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (confirmHeldInclude) {
      keepHiddenBtnRef.current?.focus();
    }
  }, [confirmHeldInclude]);

  // Clear preview toggles, consent, and AI results on Quick hide or auto-lock.
  useEffect(() => {
    setExtraWordsInput('');
    setIncludeHeldMessages(false);
    setConfirmHeldInclude(false);
    setConsentChecked(false);
    setConsentedPreview(null);
    setErrorMessage(null);
    setClaims(null);
    setDroppedCount(0);
    setDroppedReasons([]);
    setModelUsed(null);
  }, [resetEpoch]);

  const savedMessages = useMemo(() => {
    const idSet = new Set(incident.messageIds);
    return messages.filter((m) => idSet.has(m.id));
  }, [incident.messageIds, messages]);

  const extraWords = useMemo(
    () => parseExtraWordsInput(extraWordsInput),
    [extraWordsInput]
  );

  const redacted = useMemo(
    () =>
      buildRedactedCasePayload(savedMessages, accounts, detectionResults, {
        includeHeldMessages,
        extraWordsToHide: extraWords,
      }),
    [savedMessages, accounts, detectionResults, includeHeldMessages, extraWords]
  );

  // Requirement 6: any change to the preview text clears consent automatically.
  useEffect(() => {
    setConsentChecked(false);
    setConsentedPreview(null);
  }, [redacted.redactedText]);

  const canSend =
    consentChecked &&
    consentedPreview === redacted.redactedText &&
    localToken.trim().length > 0 &&
    redacted.messages.length > 0 &&
    !busy;

  const activeClaims = claims ? claims.filter((c) => !c.rejected) : [];
  const rejectedCount = claims ? claims.filter((c) => c.rejected).length : 0;

  async function handleSend() {
    if (!canSend) {
      return;
    }
    setBusy(true);
    setErrorMessage(null);
    setClaims(null);
    setDroppedCount(0);
    setDroppedReasons([]);
    setModelUsed(null);

    // Send the exact preview snapshot that the user consented to.
    const approvedText = consentedPreview!;
    const approvedMessages = redacted.messages;
    const response = await requestAiCaseReview({
      redactedText: approvedText,
      messages: approvedMessages,
      localToken,
    });

    // Clear consent after each send so nothing can be re-sent without consenting again.
    setConsentChecked(false);
    setConsentedPreview(null);

    if (!response.ok) {
      setErrorMessage(response.error);
      setBusy(false);
      return;
    }

    const check = verifyAiClaims(response.claims, approvedMessages);
    setClaims(check.verified);
    setDroppedCount(check.droppedCount);
    setDroppedReasons(check.droppedReasons);
    setModelUsed(response.model);
    setBusy(false);
  }

  function handleRejectClaim(claimId: string) {
    setClaims((prev) =>
      prev
        ? prev.map((item) =>
            item.id === claimId ? { ...item, rejected: true } : item
          )
        : null
    );
  }

  return (
    <section aria-labelledby="ai-review-heading">
      <div className="screen-header">
        <div>
          <h1 id="ai-review-heading" className="h1-spacious">
            Optional AI case review
          </h1>
          <p className="screen-subtitle">
            Review a redacted copy of your saved messages through your local
            backend (127.0.0.1:8001). Images and attachments are never sent.
            Nothing leaves your device unless you check consent and send.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            onClick={onBackToCase}
          >
            Back to case
          </button>
          <span className="sim-note">Simulated environment</span>
        </div>
      </div>

      <div
        className="state-panel mt-6"
        role="note"
        style={{ borderLeft: '3px solid var(--cyan)' }}
      >
        <p style={{ fontWeight: 700, marginBottom: '6px' }}>
          Check the preview carefully before sending
        </p>
        <p className="thread-subline">
          Check carefully: automated redaction may miss names, especially
          nicknames and Hindi or Telugu spellings. Add any words you want hidden
          below and confirm the preview before sending.
        </p>
      </div>

      <div className="state-panel mt-6">
        <h2 style={{ marginBottom: '12px' }}>1. Redact and check preview</h2>

        <div className="mb-4">
          <label
            htmlFor="ai-extra-words"
            style={{ display: 'block', fontWeight: 700, marginBottom: '6px' }}
          >
            Extra words or names to hide (comma-separated)
          </label>
          <input
            id="ai-extra-words"
            type="text"
            className="field-input"
            style={{ width: '100%' }}
            value={extraWordsInput}
            onChange={(e) => setExtraWordsInput(e.target.value)}
            placeholder="e.g. nickname, मीरा, మీరా, hostel name"
          />
          {extraWords.length > 0 && (
            <p className="thread-subline mt-1">
              Hiding {extraWords.length}{' '}
              {extraWords.length === 1 ? 'extra term' : 'extra terms'} in the
              preview below.
            </p>
          )}
        </div>

        <div className="mb-4">
          <label className="flex items-start gap-2" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={includeHeldMessages}
              onChange={(e) => {
                if (e.target.checked) {
                  setConfirmHeldInclude(true);
                } else {
                  setConfirmHeldInclude(false);
                  setIncludeHeldMessages(false);
                }
              }}
            />
            <span>Include held message text from Protected View</span>
          </label>

          {confirmHeldInclude && !includeHeldMessages && (
            <div
              className="media-placeholder mt-2"
              role="group"
              aria-label="Confirm including held messages"
            >
              <p className="thread-subline mb-2">
                Held messages are excluded by default so sensitive or
                threatening text is not sent. Show and include them in this
                redacted preview?
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  ref={keepHiddenBtnRef}
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    setConfirmHeldInclude(false);
                    setIncludeHeldMessages(false);
                  }}
                >
                  Keep hidden
                </button>
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
                  onClick={() => {
                    setConfirmHeldInclude(false);
                    setIncludeHeldMessages(true);
                  }}
                >
                  Show message
                </button>
              </div>
            </div>
          )}
        </div>

        <p className="thread-subline mb-2">
          {redacted.messages.length}{' '}
          {redacted.messages.length === 1 ? 'message' : 'messages'} ready ·{' '}
          {redacted.excludedHeldCount} held{' '}
          {redacted.excludedHeldCount === 1 ? 'message' : 'messages'} excluded ·{' '}
          {redacted.replacedTermsCount} name or handle{' '}
          {redacted.replacedTermsCount === 1 ? 'replacement' : 'replacements'}{' '}
          · 0 images or attachments included.
        </p>

        <label
          htmlFor="ai-redacted-preview"
          style={{ display: 'block', fontWeight: 700, marginBottom: '6px' }}
        >
          Exact redacted text that will be sent
        </label>
        <textarea
          id="ai-redacted-preview"
          className="field-input"
          rows={10}
          readOnly
          style={{ width: '100%' }}
          value={
            redacted.redactedText ||
            'No messages are available to include in this preview.'
          }
        />
      </div>

      <div className="state-panel mt-6">
        <h2 style={{ marginBottom: '12px' }}>2. Local token and consent</h2>

        <div className="mb-4">
          <label
            htmlFor="ai-local-token"
            style={{ display: 'block', fontWeight: 700, marginBottom: '6px' }}
          >
            Local service token
          </label>
          <input
            id="ai-local-token"
            type="password"
            autoComplete="off"
            className="field-input"
            style={{ width: '100%' }}
            value={localToken}
            onChange={(e) => onLocalTokenChange(e.target.value)}
            placeholder="Paste token printed when the port 8001 service started"
          />
          <p className="thread-subline mt-1">
            Kept in memory only and cleared on Quick hide or auto-lock. Start
            command: <code>{STARTUP_COMMAND}</code>
          </p>
        </div>

        <label
          className="flex items-start gap-2 mb-4"
          style={{ cursor: 'pointer' }}
        >
          <input
            type="checkbox"
            checked={consentChecked}
            onChange={(e) => {
              const checked = e.target.checked;
              setConsentChecked(checked);
              setConsentedPreview(checked ? redacted.redactedText : null);
            }}
          />
          <span>
            I have checked this exact preview and consent to send it to
            OpenRouter via my local backend (zero data retention required).
          </span>
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!canSend}
            onClick={() => void handleSend()}
          >
            {busy ? 'Sending redacted text...' : 'Send for AI review'}
          </button>
          <span className="thread-subline">
            Requests enforce zero data retention and deny data collection.
            Changing the preview clears consent.
          </span>
        </div>
      </div>

      {errorMessage && (
        <div className="state-panel state-panel-error mt-6" role="alert">
          <h3 className="mb-2">AI review unavailable</h3>
          <p>{errorMessage}</p>
        </div>
      )}

      {claims !== null && (
        <div className="state-panel mt-6" aria-label="AI review results">
          <h2 style={{ marginBottom: '8px' }}>AI review results</h2>
          <p className="thread-subline mb-2">
            A matching quote shows the text exists in what you sent; it does not
            prove the interpretation is right.
          </p>
          <p className="thread-subline mb-4">
            AI output triggers no actions and never changes local warnings,
            account links, evidence records, or complaint drafts.
            {modelUsed ? ` Model: ${modelUsed}.` : ''}
            {droppedCount > 0
              ? ` Dropped ${droppedCount} unverified or too-short ${
                  droppedCount === 1 ? 'claim' : 'claims'
                }.`
              : ''}
            {rejectedCount > 0
              ? ` Rejected by you: ${rejectedCount}.`
              : ''}
          </p>

          {activeClaims.length === 0 ? (
            <p className="thread-subline">
              No verified AI claims to show.
              {droppedReasons.length > 0 ? ' All returned claims were dropped.' : ''}
            </p>
          ) : (
            <ul className="case-plain-list">
              {activeClaims.map((item) => (
                <li key={item.id}>
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 mb-1"
                  >
                    <span style={{ fontWeight: 700 }}>
                      {item.label} · {item.accountLabel} ({item.messageId})
                    </span>
                    <button
                      type="button"
                      className="btn btn-quiet btn-sm"
                      onClick={() => handleRejectClaim(item.id)}
                    >
                      Reject claim
                    </button>
                  </div>
                  <p className="mb-2">{item.claim}</p>
                  <blockquote
                    className="media-placeholder"
                    style={{
                      margin: 0,
                      borderLeft: '3px solid var(--line)',
                    }}
                  >
                    <span
                      className="thread-subline"
                      style={{ display: 'block', marginBottom: '4px' }}
                    >
                      Checked quote from sent redacted text
                    </span>
                    <span>&ldquo;{item.quote}&rdquo;</span>
                  </blockquote>
                </li>
              ))}
            </ul>
          )}

          {droppedReasons.length > 0 && (
            <details className="mt-4">
              <summary className="thread-subline" style={{ cursor: 'pointer' }}>
                Why {droppedReasons.length}{' '}
                {droppedReasons.length === 1 ? 'claim was' : 'claims were'}{' '}
                dropped
              </summary>
              <ul className="case-plain-list mt-2">
                {droppedReasons.map((reason, idx) => (
                  <li key={`${idx}-${reason}`} className="thread-subline">
                    {reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </section>
  );
}
