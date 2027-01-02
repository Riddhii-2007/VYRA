import { useEffect, useMemo, useRef, useState, type ClipboardEvent } from 'react';
import type {
  ChainVerificationResult,
  SealedEvidenceEntry,
} from '../crypto/chain-types';
import { maskPrivateDetails } from '../detection/privateDetails';
import type { MessageDetectionResult } from '../detection/types';
import type { StoredManipulationCheck } from '../media/imageForensics';
import type { Account, Incident, MediaItem, Message } from '../types/domain';
import {
  buildComplaintPack,
  buildExportableComplaintDocument,
  buildExportableEvidenceIndexJson,
  EMPTY_VICTIM_DETAILS,
  HELD_MEDIA_PLACEHOLDER,
  HELD_MESSAGE_PLACEHOLDER,
  type ComplaintOptions,
  type VictimProvidedDetails,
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
  media?: MediaItem[];
  sealedEntries?: SealedEvidenceEntry[];
  verification?: ChainVerificationResult | null;
  receiptStatus?: 'timestamped' | 'not_timestamped' | null;
  receiptServerTime?: string | null;
  signerFingerprint?: string | null;
  perceptualHashes?: Record<
    string,
    { hash: string | null; error: string | null }
  >;
  manipulationChecks?: Record<string, StoredManipulationCheck | null>;
  resetEpoch?: number;
  onOpenEvidence?: () => void;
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
  media = [],
  sealedEntries = [],
  verification = null,
  receiptStatus = null,
  receiptServerTime = null,
  signerFingerprint = null,
  perceptualHashes,
  manipulationChecks,
  resetEpoch = 0,
  onOpenEvidence,
}: ComplaintScreenProps) {
  const [confirmHeldInclude, setConfirmHeldInclude] = useState(false);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [copyPreview, setCopyPreview] = useState<CopyPreviewState | null>(null);
  const [victimDetails, setVictimDetails] = useState<VictimProvidedDetails>(
    EMPTY_VICTIM_DETAILS
  );
  const [excludedMessageIds, setExcludedMessageIds] = useState<Set<string>>(
    () => new Set()
  );
  const [excludedMediaIds, setExcludedMediaIds] = useState<Set<string>>(
    () => new Set()
  );
  const [exportApproved, setExportApproved] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [showImageryRule, setShowImageryRule] = useState(false);
  const keepHiddenBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setVictimDetails(EMPTY_VICTIM_DETAILS);
    setExportApproved(false);
    setExportStatus(null);
    setCopyPreview(null);
  }, [resetEpoch]);

  useEffect(() => {
    setExcludedMessageIds(new Set());
    setExcludedMediaIds(new Set());
    setExportApproved(false);
    setExportStatus(null);
  }, [incident.id]);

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

  const savedCaseMessages = useMemo(() => {
    const idSet = new Set(incident.messageIds);
    return messages.filter((m) => idSet.has(m.id));
  }, [incident.messageIds, messages]);

  const caseMediaList = useMemo(() => {
    const byId = new Map(media.map((item) => [item.id, item]));
    const ids = new Set<string>(incident.mediaIds);
    for (const msg of savedCaseMessages) {
      for (const mid of msg.mediaIds) {
        ids.add(mid);
      }
    }
    return Array.from(ids)
      .map((id) => byId.get(id))
      .filter((item): item is MediaItem => Boolean(item));
  }, [media, incident.mediaIds, savedCaseMessages]);

  const heldMediaIds = useMemo(() => {
    const set = new Set<string>();
    if (options.includeHeldMessages) {
      return set;
    }
    for (const msg of savedCaseMessages) {
      if (detectionResults.get(msg.id)?.action === 'hold') {
        for (const mid of msg.mediaIds) {
          set.add(mid);
        }
      }
    }
    return set;
  }, [savedCaseMessages, detectionResults, options.includeHeldMessages]);

  const selectedMessageIds = useMemo(
    () =>
      savedCaseMessages
        .map((m) => m.id)
        .filter((id) => !excludedMessageIds.has(id)),
    [savedCaseMessages, excludedMessageIds]
  );

  const selectedMediaIds = useMemo(
    () =>
      caseMediaList
        .map((m) => m.id)
        .filter((id) => !excludedMediaIds.has(id)),
    [caseMediaList, excludedMediaIds]
  );

  const pack = useMemo(
    () =>
      buildComplaintPack(
        incident,
        accounts,
        messages,
        detectionResults,
        options,
        {
          mediaItems: media,
          sealedEntries,
          verification,
          receiptStatus,
          receiptServerTime,
          signerFingerprint,
          perceptualHashes,
          manipulationChecks,
          selectedMessageIds,
          selectedMediaIds,
          victimDetails,
        }
      ),
    [
      incident,
      accounts,
      messages,
      detectionResults,
      options,
      media,
      sealedEntries,
      verification,
      receiptStatus,
      receiptServerTime,
      signerFingerprint,
      perceptualHashes,
      manipulationChecks,
      selectedMessageIds,
      selectedMediaIds,
      victimDetails,
    ]
  );

  const platformValue = draftState.platformDraft ?? pack.platformDraft;
  const cybercrimeValue = draftState.cybercrimeDraft ?? pack.cybercrimeDraft;

  function triggerDownload(content: string, mimeType: string, fileName: string) {
    try {
      const blob = new Blob([content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      return true;
    } catch {
      return false;
    }
  }

  function handleExportDocument() {
    if (!exportApproved) {
      return;
    }
    const text = buildExportableComplaintDocument({
      incidentTitle: incident.title,
      pack,
      platformDraft: platformValue,
      cybercrimeDraft: cybercrimeValue,
      options,
    });
    const ok = triggerDownload(
      text,
      'text/plain;charset=utf-8',
      `vyra-complaint-${incident.id}.txt`
    );
    setExportStatus(
      ok
        ? 'Complaint document downloaded locally. VYRA has not submitted this complaint to any service.'
        : 'Could not download the file in this browser.'
    );
  }

  function handleExportIndexJson() {
    if (!exportApproved) {
      return;
    }
    const json = buildExportableEvidenceIndexJson({
      incidentId: incident.id,
      incidentTitle: incident.title,
      pack,
      options,
    });
    const ok = triggerDownload(
      json,
      'application/json;charset=utf-8',
      `vyra-evidence-index-${incident.id}.json`
    );
    setExportStatus(
      ok
        ? 'Evidence index JSON downloaded locally. VYRA has not submitted this complaint to any service.'
        : 'Could not download the file in this browser.'
    );
  }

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
        <span className="sim-note">{pack.environmentLabel}</span>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-quiet btn-sm"
          onClick={onBackToCase}
        >
          Back to case
        </button>
        {onOpenEvidence && (
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            onClick={onOpenEvidence}
          >
            Open evidence vault
          </button>
        )}
      </div>

      {/* Calm "What now?" card with verified official guidance */}
      <div className="state-panel mt-5" aria-label="What now?">
        <h2 className="mb-2">What now?</h2>
        <p className="mb-3" style={{ color: 'var(--muted)' }}>
          Take things at your own pace. Save anything you want to keep, and
          reach out only when you feel ready. VYRA never submits complaints on
          your behalf.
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
            · Official National Cyber Crime Reporting Portal (NCRP) — opens in a
            new tab only if you select it.
          </li>
        </ul>
        <div className="media-placeholder mt-3">
          <p className="media-placeholder-title">
            How official filing works (no public third-party API)
          </p>
          <p className="media-placeholder-meta mt-1">
            India&rsquo;s NCRP portal does not offer a public API for third-party
            apps to submit complaints directly. To file officially: (1) open
            cybercrime.gov.in and verify your mobile number via OTP, (2) choose
            the appropriate category, (3) paste or adapt the reviewed summary
            and upload your real saved evidence, and (4) save the official
            Acknowledgment Number issued by the portal.
          </p>
        </div>
        <div className="media-placeholder mt-2">
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            aria-expanded={showImageryRule}
            onClick={() => setShowImageryRule((open) => !open)}
          >
            {showImageryRule
              ? 'Hide takedown rule (specific imagery only)'
              : 'View takedown rule (intimate or morphed images only)'}
          </button>
          {showImageryRule && (
            <p className="media-placeholder-meta mt-2">
              Under India&rsquo;s IT Rules, Rule 3(2)(b) (as amended in 2026),
              intermediaries must act within two hours on complaints about
              content exposing private areas, full or partial nudity, sexual
              acts, or electronic impersonation including artificially morphed
              images or deepfakes. This timeline applies only to that category
              of content and not to unrelated messages.
            </p>
          )}
        </div>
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

      {/* Optional victim-provided details (in memory only) */}
      <div className="state-panel mt-5" aria-label="Your details (optional)">
        <h3 className="mb-2">Your details (optional, local memory only)</h3>
        <p className="media-placeholder-meta mb-3">
          Leave blank if you prefer to fill these in directly on an official
          portal. Values stay in memory only and clear on Quick hide or vault
          lock.
        </p>
        <div className="inbox-filters">
          <div className="filter-field">
            <label htmlFor="complaint-victim-name" className="filter-label">
              Name or alias
            </label>
            <input
              id="complaint-victim-name"
              type="text"
              className="field-input"
              value={victimDetails.displayName}
              onChange={(e) => {
                setVictimDetails((prev) => ({
                  ...prev,
                  displayName: e.target.value,
                }));
                setExportApproved(false);
              }}
              placeholder="Optional"
            />
          </div>
          <div className="filter-field">
            <label htmlFor="complaint-victim-contact" className="filter-label">
              Preferred contact
            </label>
            <input
              id="complaint-victim-contact"
              type="text"
              className="field-input"
              value={victimDetails.contactInfo}
              onChange={(e) => {
                setVictimDetails((prev) => ({
                  ...prev,
                  contactInfo: e.target.value,
                }));
                setExportApproved(false);
              }}
              placeholder="Optional"
            />
          </div>
        </div>
        <div className="filter-field mt-3">
          <label htmlFor="complaint-incident-note" className="filter-label">
            Your incident summary note
          </label>
          <textarea
            id="complaint-incident-note"
            className="field-input"
            rows={3}
            value={victimDetails.incidentNote}
            onChange={(e) => {
              setVictimDetails((prev) => ({
                ...prev,
                incidentNote: e.target.value,
              }));
              setExportApproved(false);
            }}
            placeholder="Describe what happened in your own words (optional)"
          />
        </div>
      </div>

      {/* User-controlled evidence selection */}
      <div className="state-panel mt-5" aria-label="Select evidence to include">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
          <h3>Select evidence to include</h3>
          <span className="evidence-count">
            {selectedMessageIds.length}/{savedCaseMessages.length} messages ·{' '}
            {selectedMediaIds.length}/{caseMediaList.length} media
          </span>
        </div>
        <p className="media-placeholder-meta mb-3">
          Uncheck any message or image you do not want in the drafts or exported
          package. Changing selection resets export approval.
        </p>

        {savedCaseMessages.length === 0 && caseMediaList.length === 0 ? (
          <p className="media-placeholder-meta">
            No saved messages or media are in this case yet.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {savedCaseMessages.map((msg) => {
              const checked = !excludedMessageIds.has(msg.id);
              const isHeld =
                detectionResults.get(msg.id)?.action === 'hold' &&
                !options.includeHeldMessages;
              const acc = accounts.find((a) => a.id === msg.accountId);
              const preview = isHeld
                ? HELD_MESSAGE_PLACEHOLDER
                : (options.includeUnmaskedPrivateDetails
                    ? msg.text
                    : maskPrivateDetails(msg.text)
                  ).slice(0, 72);
              return (
                <label key={msg.id} className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      setExcludedMessageIds((prev) => {
                        const next = new Set(prev);
                        if (e.target.checked) next.delete(msg.id);
                        else next.add(msg.id);
                        return next;
                      });
                      setExportApproved(false);
                    }}
                  />
                  <span>
                    <strong>
                      {options.hideHandles
                        ? 'Saved message'
                        : acc?.handle ?? msg.accountId}
                    </strong>{' '}
                    ({formatFullTime(msg.claimedAt)}) — {preview}
                    {msg.isSimulated ? ' · Simulated' : ''}
                  </span>
                </label>
              );
            })}

            {caseMediaList.map((item) => {
              const checked = !excludedMediaIds.has(item.id);
              const isHeld = heldMediaIds.has(item.id);
              const label = isHeld ? HELD_MEDIA_PLACEHOLDER : item.fileName;
              return (
                <label key={item.id} className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      setExcludedMediaIds((prev) => {
                        const next = new Set(prev);
                        if (e.target.checked) next.delete(item.id);
                        else next.add(item.id);
                        return next;
                      });
                      setExportApproved(false);
                    }}
                  />
                  <span>
                    <strong>Media:</strong> {label}
                    {item.sha256
                      ? ` · SHA-256: ${item.sha256.slice(0, 10)}…`
                      : ' · Unhashed placeholder'}
                    {item.isSimulated ? ' · Simulated' : ''}
                  </span>
                </label>
              );
            })}
          </div>
        )}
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

      {/* Harassment patterns & progression (only when real signals exist) */}
      {pack.progressionHighlights.length > 0 && (
        <div
          className="state-panel mt-5"
          aria-label="Behaviour patterns and progression"
        >
          <h2 className="mb-2">Behaviour patterns &amp; progression (signals only)</h2>
          <p className="media-placeholder-meta mb-2">
            Rule-based temporal signals derived from selected messages. Not
            legal or technical proof.
          </p>
          <ul className="case-plain-list">
            {pack.progressionHighlights.map((line, idx) => (
              <li key={idx}>{line}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Evidence index & integrity status */}
      <div className="state-panel mt-5" aria-label="Evidence index and integrity">
        <h2 className="mb-2">Evidence index &amp; integrity</h2>
        <p className="media-placeholder-meta mb-2">
          Chain status: <strong>{pack.integritySummary.vaultStatus}</strong> ·
          Sealed entries: {pack.integritySummary.recordCount} · Timestamp:{' '}
          {pack.integritySummary.receiptStatus === 'timestamped'
            ? `Timestamped (${pack.integritySummary.receiptServerTime})`
            : 'Not yet timestamped'}
        </p>
        {pack.evidenceIndex.length === 0 ? (
          <p style={{ color: 'var(--muted)' }}>
            No evidence items are currently selected.
          </p>
        ) : (
          <ul className="case-plain-list">
            {pack.evidenceIndex.map((entry) => (
              <li key={entry.id}>
                <div style={{ fontWeight: 700 }}>
                  {entry.id} · {entry.recordKind === 'media' ? 'Media' : 'Message'} ·{' '}
                  {entry.label}
                </div>
                <div className="thread-subline">
                  {entry.provenanceLabel} · {entry.verificationLabel}
                  {entry.sha256 ? ` · SHA-256: ${entry.sha256.slice(0, 12)}…` : ''}
                  {entry.manipulationSummary
                    ? ` · ${entry.manipulationSummary}`
                    : ''}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Honest missing information & limitations */}
      <div
        className="state-panel mt-5"
        aria-label="Missing information and limitations"
      >
        <h2 className="mb-2">Missing information &amp; limitations</h2>
        <ul className="case-plain-list">
          {pack.missingInformation.map((item, idx) => (
            <li key={idx}>{item}</li>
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

      {/* Explicit approval and local export package */}
      <div
        className="state-panel mt-5"
        aria-label="Approve and export complaint package"
      >
        <h2 className="mb-2">Approve &amp; export complaint package</h2>
        <p className="media-placeholder-meta mb-3">
          Downloads are created locally on your device. VYRA never sends or
          submits this package to any platform or portal.
        </p>
        <label className="flex items-start gap-2 mb-3">
          <input
            type="checkbox"
            checked={exportApproved}
            onChange={(e) => setExportApproved(e.target.checked)}
          />
          <span>
            I have reviewed the selected evidence, redactions, and drafts above
            and approve generating this local export package.
          </span>
        </label>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!exportApproved}
            onClick={handleExportDocument}
          >
            Download complaint document (.txt)
          </button>
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            disabled={!exportApproved}
            onClick={handleExportIndexJson}
          >
            Download evidence index (.json)
          </button>
        </div>
        {exportStatus && (
          <p
            className="media-placeholder-meta mt-2"
            role="status"
            aria-live="polite"
          >
            {exportStatus}
          </p>
        )}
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
