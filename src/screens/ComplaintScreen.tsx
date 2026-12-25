import { useEffect, useMemo, useRef, useState, type ClipboardEvent } from 'react';
import { maskPrivateDetails } from '../detection/privateDetails';
import type { MessageDetectionResult } from '../detection/types';
import type { Account, Incident, Message } from '../types/domain';
import {
  buildComplaintPack,
  type ComplaintOptions,
} from '../utils/complaintPack';
import { formatFullTime } from '../utils/format';

export interface ComplaintDraftState {
  platformDraft: string | null;
  cybercrimeDraft: string | null;
}

interface ComplaintScreenProps {
  incident: Incident;
  accounts: Account[];
  messages: Message[];
  detectionResults: Map<string, MessageDetectionResult>;
  options: ComplaintOptions;
  onOptionsChange: (next: ComplaintOptions) => void;
  draftState: ComplaintDraftState;
  onDraftStateChange: (next: ComplaintDraftState) => void;
  onBackToCase: () => void;
}

interface CopyPreviewState {
  which: 'platform' | 'cybercrime';
  maskedText: string;
}

export function ComplaintScreen({
  incident,
  accounts,
  messages,
  detectionResults,
  options,
  onOptionsChange,
  draftState,
  onDraftStateChange,
  onBackToCase,
}: ComplaintScreenProps) {
  const [confirmHeldInclude, setConfirmHeldInclude] = useState(false);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [copyPreview, setCopyPreview] = useState<CopyPreviewState | null>(null);
  const keepHiddenBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (confirmHeldInclude) {
      keepHiddenBtnRef.current?.focus();
    }
  }, [confirmHeldInclude]);

  useEffect(() => {
    if (!options.includeHeldMessages) {
      setConfirmHeldInclude(false);
    }
  }, [options.includeHeldMessages]);

  const pack = useMemo(
    () =>
      buildComplaintPack(
        incident,
        accounts,
        messages,
        detectionResults,
        options
      ),
    [incident, accounts, messages, detectionResults, options]
  );

  const platformValue = draftState.platformDraft ?? pack.platformDraft;
  const cybercrimeValue = draftState.cybercrimeDraft ?? pack.cybercrimeDraft;

  async function writeClipboard(text: string, label: string) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      }
      setCopyStatus(label);
    } catch {
      setCopyStatus('Could not access clipboard. Select the text and copy it manually.');
    }
  }

  function handleCopyButton(which: 'platform' | 'cybercrime', text: string) {
    setCopyStatus(null);
    if (!options.includeUnmaskedPrivateDetails) {
      const maskedText = maskPrivateDetails(text);
      if (maskedText !== text) {
        // Show the masked result BEFORE the user copies and pastes it elsewhere.
        setCopyPreview({ which, maskedText });
        return;
      }
    }
    setCopyPreview(null);
    void writeClipboard(
      text,
      which === 'platform'
        ? 'Copied platform complaint draft.'
        : 'Copied cybercrime report draft.'
    );
  }

  function handleTextareaCopy(
    which: 'platform' | 'cybercrime',
    fullText: string,
    event: ClipboardEvent<HTMLTextAreaElement>
  ) {
    if (options.includeUnmaskedPrivateDetails) {
      return;
    }
    const target = event.currentTarget;
    const selected =
      target.selectionEnd > target.selectionStart
        ? fullText.slice(target.selectionStart, target.selectionEnd)
        : fullText;
    const masked = maskPrivateDetails(selected);
    if (masked !== selected) {
      event.clipboardData.setData('text/plain', masked);
      event.preventDefault();
      setCopyPreview({ which, maskedText: masked });
      setCopyStatus('Copied text with private details masked.');
    }
  }

  function handleHeldToggle() {
    if (options.includeHeldMessages) {
      onOptionsChange({ ...options, includeHeldMessages: false });
      onDraftStateChange({ platformDraft: null, cybercrimeDraft: null });
      return;
    }
    setConfirmHeldInclude(true);
  }

  function handleOptionToggle(
    patch: Partial<ComplaintOptions>,
    clearEdits = false
  ) {
    onOptionsChange({ ...options, ...patch });
    setCopyPreview(null);
    if (clearEdits) {
      onDraftStateChange({ platformDraft: null, cybercrimeDraft: null });
    }
  }

  return (
    <section aria-labelledby="complaint-heading">
      <div className="screen-header">
        <div>
          <h1 id="complaint-heading">Complaint helper</h1>
          <p className="screen-subtitle">
            Review a plain summary, edit your drafts, and decide what to copy.
            VYRA sends nothing anywhere.
          </p>
        </div>
        <span className="sim-note">Simulated environment</span>
      </div>

      <div className="mt-4">
        <button
          type="button"
          className="btn btn-quiet btn-sm"
          onClick={onBackToCase}
        >
          Back to case
        </button>
      </div>

      {/* Calm "What now?" card */}
      <div className="state-panel mt-5" aria-label="What now?">
        <h2 className="mb-2">What now?</h2>
        <p className="mb-3" style={{ color: 'var(--muted)' }}>
          Take things at your own pace. Save anything you want to keep, and
          reach out only when you feel ready.
        </p>
        <ul className="case-plain-list">
          <li>
            <strong>1930</strong> · National cybercrime helpline (India)
          </li>
          <li>
            <strong>112</strong> · Emergency services
          </li>
          <li>
            <a
              href="https://cybercrime.gov.in"
              target="_blank"
              rel="noopener noreferrer"
            >
              cybercrime.gov.in
            </a>{' '}
            · Official cybercrime reporting portal (opens in a new tab only if
            you select it)
          </li>
        </ul>
      </div>

      {/* Privacy and inclusion controls */}
      <div className="state-panel mt-5" aria-label="Draft privacy controls">
        <h3 className="mb-2">Choose what to include</h3>
        <p className="media-placeholder-meta mb-3">
          Private details are masked by default, and held messages stay hidden
          until you choose to show them.
        </p>

        <div className="flex flex-col gap-3">
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={options.hideHandles}
              onChange={(e) =>
                handleOptionToggle({ hideHandles: e.target.checked }, true)
              }
            />
            <span>
              Hide sender handles (replace with Account A, Account B, and so on)
            </span>
          </label>

          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={options.includeUnmaskedPrivateDetails}
              onChange={(e) =>
                handleOptionToggle(
                  { includeUnmaskedPrivateDetails: e.target.checked },
                  true
                )
              }
            />
            <span>
              Include unmasked private details (Aadhaar, PAN, bank/IFSC, card,
              UPI, OTP, phone, address)
            </span>
          </label>

          {options.includeUnmaskedPrivateDetails && (
            <p
              className="media-placeholder-meta"
              role="note"
              style={{ color: 'var(--color-warning)' }}
            >
              Warning: unmasked private details are now visible in these drafts
              and will be copied if you copy them. Keep drafts private.
            </p>
          )}

          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={options.includeHeldMessages}
              onChange={handleHeldToggle}
            />
            <span>Include held message text from Protected View</span>
          </label>

          {confirmHeldInclude && !options.includeHeldMessages && (
            <div
              className="media-placeholder"
              role="group"
              aria-label="Confirm including held messages"
              style={{ borderLeft: '3px solid var(--color-danger)' }}
            >
              <p className="media-placeholder-meta mb-2">
                Include held message text in the summary, timeline, and drafts?
                It may contain threatening or distressing wording.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  ref={keepHiddenBtnRef}
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setConfirmHeldInclude(false)}
                >
                  Keep hidden
                </button>
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
                  onClick={() => {
                    setConfirmHeldInclude(false);
                    handleOptionToggle({ includeHeldMessages: true }, true);
                  }}
                >
                  Show message
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Plain summary */}
      <div className="state-panel mt-5" aria-label="Plain summary">
        <h2 className="mb-2">Plain summary</h2>
        <ul className="case-plain-list">
          {pack.summaryLines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      </div>

      {/* Chronological timeline */}
      <div className="state-panel mt-5" aria-label="Saved timeline">
        <h2 className="mb-2">Saved timeline</h2>
        {pack.timelineItems.length === 0 ? (
          <p style={{ color: 'var(--muted)' }}>
            No messages are saved in this case yet. Save messages from the Inbox
            to include them here.
          </p>
        ) : (
          <ol className="case-plain-list">
            {pack.timelineItems.map((item) => (
              <li key={item.messageId}>
                <div style={{ fontWeight: 700 }}>
                  {item.positionLabel} · {item.accountLabel}
                </div>
                <div className="thread-subline">
                  Claimed: {formatFullTime(item.claimedAt)} · Imported:{' '}
                  {formatFullTime(item.importedAt)} · {item.signalLabel}
                </div>
                <p className="mt-1">{item.displayText}</p>
              </li>
            ))}
          </ol>
        )}
      </div>

      {/* Drafts */}
      <div className="state-panel mt-5">
        <h2 className="mb-2">Draft platform complaint</h2>
        <p className="media-placeholder-meta mb-2">
          Edit as needed. VYRA does not submit this; you review and send it
          yourself. Draft edits stay in memory while you switch screens and are
          never saved unencrypted.
        </p>
        <label htmlFor="draft-platform" className="filter-label">
          Platform complaint draft
        </label>
        <textarea
          id="draft-platform"
          className="field-input case-note-area mt-2"
          rows={10}
          value={platformValue}
          onChange={(e) =>
            onDraftStateChange({
              ...draftState,
              platformDraft: e.target.value,
            })
          }
          onCopy={(e) => handleTextareaCopy('platform', platformValue, e)}
        />
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => handleCopyButton('platform', platformValue)}
          >
            Copy platform draft
          </button>
          {draftState.platformDraft !== null && (
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={() =>
                onDraftStateChange({ ...draftState, platformDraft: null })
              }
            >
              Reset platform draft
            </button>
          )}
        </div>
      </div>

      <div className="state-panel mt-5">
        <h2 className="mb-2">Draft cybercrime report</h2>
        <p className="media-placeholder-meta mb-2">
          Edit as needed. VYRA does not submit this; you review and send it
          yourself.
        </p>
        <label htmlFor="draft-cybercrime" className="filter-label">
          Cybercrime report draft
        </label>
        <textarea
          id="draft-cybercrime"
          className="field-input case-note-area mt-2"
          rows={10}
          value={cybercrimeValue}
          onChange={(e) =>
            onDraftStateChange({
              ...draftState,
              cybercrimeDraft: e.target.value,
            })
          }
          onCopy={(e) => handleTextareaCopy('cybercrime', cybercrimeValue, e)}
        />
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => handleCopyButton('cybercrime', cybercrimeValue)}
          >
            Copy cybercrime draft
          </button>
          {draftState.cybercrimeDraft !== null && (
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={() =>
                onDraftStateChange({ ...draftState, cybercrimeDraft: null })
              }
            >
              Reset cybercrime draft
            </button>
          )}
        </div>
      </div>

      {copyPreview && (
        <div
          className="state-panel mt-5"
          role="region"
          aria-label="Masked copy preview"
          style={{ borderLeft: '3px solid var(--color-warning)' }}
        >
          <h3 className="mb-2">Review masked text before copying</h3>
          <p className="media-placeholder-meta mb-2">
            Copying will mask private details found in this draft. Review the
            text below before pasting it elsewhere.
          </p>
          <textarea
            className="field-input case-note-area"
            rows={8}
            readOnly
            aria-label="Masked copy text"
            value={copyPreview.maskedText}
          />
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                void writeClipboard(
                  copyPreview.maskedText,
                  'Copied masked draft to clipboard.'
                );
                setCopyPreview(null);
              }}
            >
              Copy masked text
            </button>
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={() => setCopyPreview(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {copyStatus && (
        <p className="message-meta-inline mt-4" role="status" aria-live="polite">
          {copyStatus}
        </p>
      )}
    </section>
  );
}
