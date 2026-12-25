import { useState, type ChangeEvent } from 'react';
import {
  verifyCasePackJson,
  type PackageVerificationReport,
} from '../crypto/package';

interface VerifierScreenProps {
  onBackToEvidence: () => void;
}

/**
 * Standalone `#verify` verifier page (Option B: leaves locked AppShell nav untouched).
 * Checks timestamp receipts strictly against the app-configured server public key
 * (never an editable field or a key solely embedded inside the package).
 */
export function VerifierScreen({ onBackToEvidence }: VerifierScreenProps) {
  const [rawJson, setRawJson] = useState('');
  const [exportPassphrase, setExportPassphrase] = useState('');
  const [expectedFingerprint, setExpectedFingerprint] = useState('');
  const [report, setReport] = useState<PackageVerificationReport | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  async function handleFileUpload(event: ChangeEvent<HTMLInputElement>) {
    setFileError(null);
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    try {
      const text = await file.text();
      setRawJson(text);
      setReport(null);
    } catch {
      setFileError('Could not read the selected file.');
    }
  }

  async function handleVerify() {
    setIsVerifying(true);
    setFileError(null);
    try {
      const result = await verifyCasePackJson(rawJson, {
        exportPassphrase,
        expectedSignerFingerprint: expectedFingerprint,
      });
      setReport(result);
    } finally {
      setIsVerifying(false);
    }
  }

  return (
    <section aria-labelledby="verify-heading">
      <div className="screen-header">
        <div>
          <h1 id="verify-heading">Verify evidence pack</h1>
          <p className="screen-subtitle">
            Check a saved case package offline to confirm its hash chain,
            signature, and expected signer fingerprint.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-quiet btn-sm"
          onClick={onBackToEvidence}
        >
          Back to evidence
        </button>
      </div>

      <div className="state-panel mt-5" style={{ maxWidth: '760px' }}>
        <div className="filter-field">
          <label htmlFor="verify-file" className="filter-label">
            Upload exported case package (.json)
          </label>
          <input
            id="verify-file"
            type="file"
            accept=".json,application/json"
            className="field-input"
            onChange={(e) => void handleFileUpload(e)}
          />
        </div>

        <div className="filter-field mt-4">
          <label htmlFor="verify-json" className="filter-label">
            Or paste package JSON
          </label>
          <textarea
            id="verify-json"
            className="field-input"
            rows={5}
            value={rawJson}
            onChange={(e) => {
              setRawJson(e.target.value);
              setReport(null);
            }}
            placeholder='{"format": "vyra-encrypted-case-pack-v1", ...}'
          />
        </div>

        <div className="filter-field mt-4">
          <label htmlFor="verify-passphrase" className="filter-label">
            Export passphrase (for encrypted packages)
          </label>
          <input
            id="verify-passphrase"
            type="password"
            className="field-input"
            value={exportPassphrase}
            onChange={(e) => setExportPassphrase(e.target.value)}
            autoComplete="off"
          />
        </div>

        <div className="filter-field mt-4">
          <label htmlFor="verify-expected-fp" className="filter-label">
            Expected signer fingerprint (obtained separately from the signer)
          </label>
          <input
            id="verify-expected-fp"
            type="text"
            className="field-input tabular-nums"
            value={expectedFingerprint}
            onChange={(e) => setExpectedFingerprint(e.target.value)}
            placeholder="Example: A1B2-C3D4-E5F6-..."
            autoComplete="off"
          />
        </div>

        {fileError && (
          <p
            className="mt-3"
            role="alert"
            style={{ color: 'var(--color-danger)', fontSize: 'var(--text-sm)' }}
          >
            {fileError}
          </p>
        )}

        <p
          className="mt-4"
          style={{ color: 'var(--color-muted)', fontSize: 'var(--text-sm)' }}
        >
          Timestamp receipts are checked only against the server public key
          configured in this app. Signer fingerprints are never filled in from
          the package.
        </p>

        <div className="mt-4 flex flex-wrap gap-3">
          <button
            type="button"
            className="btn btn-primary"
            disabled={!rawJson.trim() || isVerifying}
            onClick={() => void handleVerify()}
          >
            {isVerifying ? 'Verifying...' : 'Verify package'}
          </button>
        </div>
      </div>

      {report && (
        <div
          className="evidence-drawer"
          role="status"
          aria-live="polite"
          data-verdict={report.verdict}
          style={{
            borderLeftColor:
              report.verdict === 'success'
                ? 'var(--color-success)'
                : report.verdict === 'warning'
                  ? 'var(--color-warning)'
                  : 'var(--color-danger)',
          }}
        >
          <h3>
            {report.verdict === 'success'
              ? 'Verified: chain, signer, and timestamp receipt are valid'
              : report.verdict === 'warning'
                ? 'Warning: chain valid, but signer or receipt is not confirmed'
                : 'Verification failed'}
          </h3>

          {report.error && (
            <p className="mt-2" style={{ color: 'var(--color-danger)' }}>
              {report.error}
            </p>
          )}

          <dl className="evidence-dl">
            <div>
              <dt>Hash chain</dt>
              <dd
                style={{
                  color: report.chain.valid
                    ? 'var(--color-success)'
                    : 'var(--color-danger)',
                }}
              >
                {report.chain.valid
                  ? `Valid (${report.chain.recordCount} records checked)`
                  : `Broken at ${report.chain.firstBrokenRecordId ?? 'unknown record'}`}
              </dd>
            </div>
            <div>
              <dt>Chain detail</dt>
              <dd>
                {report.chain.valid
                  ? 'All record hashes and links match in sequence.'
                  : report.chain.reason}
              </dd>
            </div>
            <div>
              <dt>Signer status</dt>
              <dd
                style={{
                  color:
                    report.signerStatus === 'confirmed'
                      ? 'var(--color-success)'
                      : 'var(--color-danger)',
                }}
              >
                {report.signerStatus === 'confirmed'
                  ? 'Signer confirmed'
                  : 'Signer not confirmed'}
              </dd>
            </div>
            <div>
              <dt>Package signer fingerprint</dt>
              <dd className="tabular-nums">
                {report.signerFingerprint || 'Unavailable'}
              </dd>
            </div>
            <div>
              <dt>Package signature</dt>
              <dd
                style={{
                  color: report.signatureValid
                    ? 'var(--color-success)'
                    : 'var(--color-danger)',
                }}
              >
                {report.signatureValid ? 'Valid ECDSA signature' : 'Invalid signature'}
              </dd>
            </div>
            <div>
              <dt>Timestamp receipt</dt>
              <dd>{report.receiptMessage}</dd>
            </div>
          </dl>

          {report.removalWarning && (
            <p
              className="mt-4"
              style={{
                color: 'var(--color-warning)',
                fontSize: 'var(--text-sm)',
                fontWeight: 700,
              }}
            >
              {report.removalWarning}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
