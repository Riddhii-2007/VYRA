import { useEffect, useMemo, useRef, useState } from 'react';
import {
  appendChainEntry,
  verifyEvidenceChain,
  type ChainVerificationResult,
  type SealedEvidenceEntry,
} from '../crypto/chain';
import { compareEarlyWarning } from '../detection/earlyWarning';
import type { AccountLink } from '../linking/types';
import type { Account, Message } from '../types/domain';

interface DemoScreenProps {
  accounts: Account[];
  messages: Message[];
  accountLinks: AccountLink[];
  vaultInitialized: boolean;
  vaultUnlocked: boolean;
  sealedRecordCount: number;
  resetEpoch: number;
  onResetDemoData: () => void;
  onOpenInbox: () => void;
  onOpenCase: () => void;
  onOpenAttackGraph: () => void;
  onOpenEvidence: () => void;
  onOpenVerifier: () => void;
}

const DEMO_ESCALATION_ACCOUNT_IDS = ['acc-rohan', 'acc-nightowl', 'acc-kiran'];

async function buildSyntheticChain(): Promise<SealedEvidenceEntry[]> {
  let chain: SealedEvidenceEntry[] = [];
  const sampleRecords = [
    {
      id: 'rec-0001',
      targetId: 'demo-msg-1',
      claimedAt: '2026-12-19T18:05:00+05:30',
      importedAt: '2026-12-20T09:11:00+05:30',
      text: 'Sample record 1: initial unsolicited message.',
    },
    {
      id: 'rec-0002',
      targetId: 'demo-msg-2',
      claimedAt: '2026-12-19T22:47:00+05:30',
      importedAt: '2026-12-20T09:11:08+05:30',
      text: 'Sample record 2: follow-up message after refusal.',
    },
    {
      id: 'rec-0003',
      targetId: 'demo-msg-3',
      claimedAt: '2026-12-20T01:12:00+05:30',
      importedAt: '2026-12-20T09:11:20+05:30',
      text: 'Sample record 3: saved escalation entry.',
    },
  ];

  for (const rec of sampleRecords) {
    const entry = await appendChainEntry(chain, {
      id: rec.id,
      entryType: 'add_message',
      targetId: rec.targetId,
      claimedAt: rec.claimedAt,
      importedAt: rec.importedAt,
      payload: { text: rec.text },
      mediaHashes: {},
    });
    chain = [...chain, entry];
  }
  return chain;
}

export function DemoScreen({
  accounts,
  messages,
  accountLinks,
  vaultInitialized,
  vaultUnlocked,
  sealedRecordCount,
  resetEpoch,
  onResetDemoData,
  onOpenInbox,
  onOpenCase,
  onOpenAttackGraph,
  onOpenEvidence,
  onOpenVerifier,
}: DemoScreenProps) {
  const [confirmImageOpen, setConfirmImageOpen] = useState(false);
  const [imageShown, setImageShown] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [resetNotice, setResetNotice] = useState<string | null>(null);

  const [syntheticOriginal, setSyntheticOriginal] = useState<
    SealedEvidenceEntry[]
  >([]);
  const [syntheticBefore, setSyntheticBefore] =
    useState<ChainVerificationResult | null>(null);
  const [syntheticTampered, setSyntheticTampered] = useState<
    SealedEvidenceEntry[] | null
  >(null);
  const [syntheticAfter, setSyntheticAfter] =
    useState<ChainVerificationResult | null>(null);
  const [tamperError, setTamperError] = useState<string | null>(null);

  const keepHiddenBtnRef = useRef<HTMLButtonElement | null>(null);
  const cancelResetBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (confirmImageOpen) {
      keepHiddenBtnRef.current?.focus();
    }
  }, [confirmImageOpen]);

  useEffect(() => {
    if (confirmResetOpen) {
      cancelResetBtnRef.current?.focus();
    }
  }, [confirmResetOpen]);

  useEffect(() => {
    setConfirmImageOpen(false);
    setImageShown(false);
    setConfirmResetOpen(false);
    setSyntheticTampered(null);
    setSyntheticAfter(null);
    setTamperError(null);
  }, [resetEpoch]);

  useEffect(() => {
    let cancelled = false;
    void buildSyntheticChain()
      .then(async (chain) => {
        const result = await verifyEvidenceChain(chain);
        if (!cancelled) {
          setSyntheticOriginal(chain);
          setSyntheticBefore(result);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTamperError(
            'Could not build the in-memory SHA-256 chain in this browser.'
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [resetEpoch]);

  const accountById = useMemo(
    () => new Map(accounts.map((a) => [a.id, a])),
    [accounts]
  );

  const escalatingSummary = useMemo(
    () =>
      DEMO_ESCALATION_ACCOUNT_IDS.map((accountId) => {
        const acc = accountById.get(accountId);
        const incoming = messages.filter(
          (m) => m.accountId === accountId && m.direction === 'incoming'
        );
        return {
          accountId,
          label: acc ? `${acc.displayName} (${acc.handle})` : accountId,
          count: incoming.length,
        };
      }),
    [accountById, messages]
  );

  const rohanComparison = useMemo(
    () =>
      compareEarlyWarning(messages.filter((m) => m.threadId === 'thr-rohan')),
    [messages]
  );

  async function handleAlterRecordTwo() {
    if (syntheticOriginal.length < 2) {
      return;
    }
    const altered = syntheticOriginal.map((entry, idx) =>
      idx === 1
        ? {
            ...entry,
            payload: {
              ...entry.payload,
              text: `${String(entry.payload.text ?? '')}!`,
            },
          }
        : entry
    );
    const result = await verifyEvidenceChain(altered);
    setSyntheticTampered(altered);
    setSyntheticAfter(result);
  }

  function handleRestoreSynthetic() {
    setSyntheticTampered(null);
    setSyntheticAfter(null);
  }

  function handleConfirmReset() {
    setConfirmResetOpen(false);
    setConfirmImageOpen(false);
    setImageShown(false);
    setSyntheticTampered(null);
    setSyntheticAfter(null);
    onResetDemoData();
    setResetNotice(
      vaultInitialized
        ? 'Demo state reset. Your encrypted IndexedDB vault was kept unchanged.'
        : 'Demo state reset to the starting sample data.'
    );
  }

  return (
    <section aria-labelledby="demo-heading">
      <div className="screen-header">
        <div>
          <h1 id="demo-heading" className="h1-spacious">
            Demo walkthrough
          </h1>
          <p className="screen-subtitle">
            A 5-step guided tour using fictional data only. Works without
            signing in and offline on your device.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            onClick={() => {
              setResetNotice(null);
              setConfirmResetOpen(true);
            }}
          >
            Reset demo data
          </button>
          <span className="sim-note">Simulated environment</span>
        </div>
      </div>

      {confirmResetOpen && (
        <div
          className="state-panel mt-5"
          role="group"
          aria-label="Confirm demo data reset"
          style={{ borderLeft: '3px solid var(--cyan)' }}
        >
          <h3 className="mb-2">Reset demo data?</h3>
          <p className="mb-2">This will remove or reset:</p>
          <ul className="case-plain-list mb-3">
            <li>Any typed test messages you added in the Inbox</li>
            <li>Any unsaved private notes in Case</li>
            <li>Inbox search text, language filter, and thread selection</li>
            <li>Released held messages and revealed private details</li>
            <li>Unsaved complaint draft edits and in-memory AI token/consent</li>
            <li>This walkthrough&rsquo;s held-image preview and tamper test</li>
            {!vaultInitialized && (
              <li>In-memory Case message selections and private note</li>
            )}
          </ul>
          <p className="thread-subline mb-3">
            {vaultInitialized
              ? 'Your encrypted IndexedDB vault, device signing key, and records already saved inside it will NOT be deleted or reset.'
              : 'No encrypted IndexedDB vault is set up yet; nothing in browser storage is deleted.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              ref={cancelResetBtnRef}
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setConfirmResetOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={handleConfirmReset}
            >
              Confirm reset
            </button>
          </div>
        </div>
      )}

      {resetNotice && (
        <div className="state-panel mt-5" role="status" aria-live="polite">
          {resetNotice}
        </div>
      )}

      <div className="state-panel mt-6" aria-labelledby="demo-step-1">
        <h2 id="demo-step-1" style={{ marginBottom: '8px' }}>
          1. Three accounts escalating
        </h2>
        <p className="thread-subline mb-3">
          Three fictional accounts message one user in English, Hinglish, and
          Telugu. Harmless classmate and library threads stay in the same inbox.
        </p>
        <ul className="case-plain-list mb-3">
          {escalatingSummary.map((row) => (
            <li key={row.accountId}>
              <strong>{row.label}</strong> &middot; {row.count} incoming demo{' '}
              {row.count === 1 ? 'message' : 'messages'}
            </li>
          ))}
        </ul>
        <p className="thread-subline mb-3">
          In Rohan&rsquo;s demo chat, single-message and build-up checks both
          first warn on{' '}
          {rohanComparison.firstSingleReaction?.displayLabel ?? 'Message 1'};
          build-up reaches Hold one incoming message sooner (
          {rohanComparison.firstBuildUpHold?.displayLabel ?? 'none'} vs{' '}
          {rohanComparison.firstSingleHold?.displayLabel ?? 'none'}).
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            onClick={onOpenInbox}
          >
            Open Inbox
          </button>
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            onClick={onOpenCase}
          >
            Open Case
          </button>
        </div>
      </div>

      <div className="state-panel mt-6" aria-labelledby="demo-step-2">
        <h2 id="demo-step-2" style={{ marginBottom: '8px' }}>
          2. Evidence-based links
        </h2>
        <p className="thread-subline mb-3">
          Links are leads only, not proof that separate accounts share an owner
          or are coordinated. Computed live from the saved case messages on your
          device.
        </p>
        {accountLinks.length === 0 ? (
          <p className="thread-subline mb-3">
            No leads found across the currently saved case messages.
          </p>
        ) : (
          <ul className="case-plain-list mb-3">
            {accountLinks.map((link) => {
              const accA = accountById.get(link.accountIds[0]);
              const accB = accountById.get(link.accountIds[1]);
              const strengthLabel =
                link.strength === 'strong'
                  ? 'Strong lead'
                  : link.strength === 'moderate'
                    ? 'Moderate lead'
                    : 'Weak lead';
              return (
                <li key={link.id}>
                  <strong>
                    {accA?.handle ?? link.accountIds[0]} &middot;{' '}
                    {accB?.handle ?? link.accountIds[1]}
                  </strong>{' '}
                  : {strengthLabel}
                  {link.isSimulated ? ' (Simulated placeholder)' : ''}
                  <div className="thread-subline">
                    {link.reasons.map((r) => `${r.label}: ${r.detail}`).join(' · ')}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <button
          type="button"
          className="btn btn-quiet btn-sm"
          onClick={onOpenAttackGraph}
        >
          Open attack graph
        </button>
      </div>

      <div className="state-panel mt-6" aria-labelledby="demo-step-3">
        <h2 id="demo-step-3" style={{ marginBottom: '8px' }}>
          3. Held image (Simulated)
        </h2>
        <p className="thread-subline mb-3">
          Nothing is analysing the image. No on-device image classifier or image
          safety scanner is built yet. This synthetic placeholder shows only how
          a held image stays covered until you confirm viewing it.
        </p>

        {!imageShown ? (
          <div
            className="media-placeholder"
            role="region"
            aria-label="Held image (Simulated)"
          >
            <p className="media-placeholder-title">Held image (Simulated)</p>
            <p className="media-placeholder-meta mb-3">
              Placeholder covered by default. No real person photo, no image
              analysis, and no safety or manipulation verdict.
            </p>
            {!confirmImageOpen ? (
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                onClick={() => setConfirmImageOpen(true)}
              >
                Show placeholder
              </button>
            ) : (
              <div
                role="group"
                aria-label="Confirm showing held image placeholder"
              >
                <p className="thread-subline mb-2">
                  Show this synthetic placeholder? Nothing real is loaded or
                  analysed.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    ref={keepHiddenBtnRef}
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => setConfirmImageOpen(false)}
                  >
                    Keep hidden
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet btn-sm"
                    onClick={() => {
                      setConfirmImageOpen(false);
                      setImageShown(true);
                    }}
                  >
                    Confirm show
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="media-placeholder">
            <p className="media-placeholder-title">
              Synthetic placeholder shown (Simulated)
            </p>
            <p className="media-placeholder-meta mb-3">
              No image bytes were loaded or analysed. VYRA never claims an image
              is safe, real, or fake.
            </p>
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={() => setImageShown(false)}
            >
              Hide again
            </button>
          </div>
        )}
      </div>

      <div className="state-panel mt-6" aria-labelledby="demo-step-4">
        <h2 id="demo-step-4" style={{ marginBottom: '8px' }}>
          4. Export the evidence pack
        </h2>
        <p className="thread-subline mb-3">
          Evidence packs are encrypted on your device with a separate export
          passphrase and signed with a non-extractable ECDSA device key. Works
          fully offline (receipts show &ldquo;Not yet timestamped&rdquo; until a
          server is reachable).
        </p>
        <p className="thread-subline mb-3">
          Current vault status:{' '}
          <strong>
            {!vaultInitialized
              ? 'No vault set up yet'
              : vaultUnlocked
                ? `Vault unlocked (${sealedRecordCount} sealed ${
                    sealedRecordCount === 1 ? 'record' : 'records'
                  })`
                : 'Vault locked'}
          </strong>
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            onClick={onOpenEvidence}
          >
            Open Evidence to export
          </button>
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            onClick={onOpenVerifier}
          >
            Open verifier
          </button>
        </div>
      </div>

      <div className="state-panel mt-6" aria-labelledby="demo-step-5">
        <h2 id="demo-step-5" style={{ marginBottom: '8px' }}>
          5. Changed record fails verification
        </h2>
        <p className="thread-subline mb-3">
          <strong>Synthetic copy for tamper test.</strong> Runs the real SHA-256
          chain verifier completely in memory on 3 synthetic records. Never
          modifies your real vault.
        </p>

        {tamperError && (
          <p className="thread-subline mb-3" role="alert">
            {tamperError}
          </p>
        )}

        {syntheticBefore && (
          <div className="media-placeholder mb-3" role="status">
            <p className="media-placeholder-title">
              Before change:{' '}
              {syntheticBefore.valid ? 'Passed verification' : 'Failed'} (
              {syntheticBefore.recordCount} of {syntheticOriginal.length}{' '}
              records checked)
            </p>
            <ul className="case-plain-list mt-2">
              {syntheticOriginal.map((entry) => (
                <li key={entry.id} className="thread-subline">
                  <strong>{entry.id}</strong>: {String(entry.payload.text ?? '')}{' '}
                  (hash {entry.recordHash.slice(0, 12)}&hellip;)
                </li>
              ))}
            </ul>
          </div>
        )}

        {syntheticAfter && syntheticTampered && (
          <div
            className="state-panel state-panel-error mb-3"
            role="alert"
            aria-label="Tamper test failure result"
          >
            <p style={{ fontWeight: 700, marginBottom: '4px' }}>
              After change: Verification failed
            </p>
            <p className="thread-subline">
              First broken record:{' '}
              <strong>
                {syntheticAfter.firstBrokenRecordId ?? 'unknown'}
              </strong>
              . {syntheticAfter.reason ?? 'Hash mismatch detected.'}
            </p>
            <p className="thread-subline mt-1">
              Altered record text: &ldquo;
              {String(syntheticTampered[1]?.payload.text ?? '')}&rdquo;
            </p>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={syntheticOriginal.length < 2 || Boolean(syntheticAfter)}
            onClick={() => void handleAlterRecordTwo()}
          >
            Alter record 2
          </button>
          {syntheticAfter && (
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={handleRestoreSynthetic}
            >
              Restore synthetic copy
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
