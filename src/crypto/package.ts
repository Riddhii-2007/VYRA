import {
  verifyEvidenceChain,
  type ChainVerificationResult,
  type SealedEvidenceEntry,
} from './chain';
import {
  computePublicKeyFingerprint,
  fingerprintsMatchExactly,
  signChainSummary,
  verifyChainSummarySignature,
  type DeviceSigningKeyPair,
} from './signing';
import {
  decryptExportPackage,
  encryptExportPackage,
  isEncryptedExportEnvelope,
  type EncryptedExportEnvelope,
} from './vault';
import {
  getConfiguredTimestampConfig,
  verifyTimestampReceiptLocally,
  type TimestampReceipt,
} from '../services/timestampClient';

export interface CasePackPayload {
  format: 'vyra-case-pack-v1';
  exportedAt: string;
  recordCount: number;
  latestHash: string | null;
  records: SealedEvidenceEntry[];
  signer: {
    publicKeyJwk: JsonWebKey;
    fingerprint: string;
  };
  signature: string;
  timestampReceipt: TimestampReceipt | null;
}

export type VerificationVerdict = 'success' | 'warning' | 'failure';

export interface PackageVerificationReport {
  verdict: VerificationVerdict;
  overallValid: boolean;
  decrypted: boolean;
  chain: ChainVerificationResult;
  signatureValid: boolean;
  signerFingerprint: string;
  signerStatus: 'confirmed' | 'unconfirmed';
  receiptStatus: 'valid' | 'missing' | 'unverified' | 'invalid';
  receiptMessage: string;
  removalWarning: string | null;
  error: string | null;
}

export const REMOVAL_WARNING_TEXT =
  'Without a valid timestamp receipt from the configured server, earlier removal or rewriting cannot be ruled out.';

export async function createSignedCasePack(
  records: SealedEvidenceEntry[],
  signingKeyPair: DeviceSigningKeyPair,
  timestampReceipt: TimestampReceipt | null
): Promise<CasePackPayload> {
  const recordCount = records.length;
  const latestHash =
    recordCount > 0 ? records[recordCount - 1]!.recordHash : null;
  const signature = await signChainSummary(
    signingKeyPair.privateKey,
    recordCount,
    latestHash
  );

  return {
    format: 'vyra-case-pack-v1',
    exportedAt: new Date().toISOString(),
    recordCount,
    latestHash,
    records,
    signer: {
      publicKeyJwk: signingKeyPair.publicKeyJwk,
      fingerprint: signingKeyPair.fingerprint,
    },
    signature,
    timestampReceipt,
  };
}

export async function exportEncryptedCasePack(
  records: SealedEvidenceEntry[],
  signingKeyPair: DeviceSigningKeyPair,
  timestampReceipt: TimestampReceipt | null,
  exportPassphrase: string,
  iterations?: number
): Promise<EncryptedExportEnvelope> {
  const payload = await createSignedCasePack(
    records,
    signingKeyPair,
    timestampReceipt
  );
  return encryptExportPackage(payload, exportPassphrase, iterations);
}

export async function verifyCasePackJson(
  rawJson: string,
  options: {
    exportPassphrase?: string;
    expectedSignerFingerprint?: string;
    configuredServerPublicKey?: string;
  } = {}
): Promise<PackageVerificationReport> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return failReport('Could not parse JSON. Check that you pasted or uploaded the full exported file.');
  }

  let decrypted = false;
  let pack: CasePackPayload;

  if (isEncryptedExportEnvelope(parsed)) {
    if (!options.exportPassphrase) {
      return failReport('This case package is encrypted. Enter the export passphrase to unlock and verify it.');
    }
    try {
      pack = await decryptExportPackage<CasePackPayload>(
        parsed,
        options.exportPassphrase
      );
      decrypted = true;
    } catch (err) {
      return failReport(
        err instanceof Error
          ? err.message
          : 'Could not decrypt the case package with that passphrase.'
      );
    }
  } else {
    pack = parsed as CasePackPayload;
  }

  if (
    !pack ||
    pack.format !== 'vyra-case-pack-v1' ||
    !Array.isArray(pack.records) ||
    !pack.signer?.publicKeyJwk ||
    typeof pack.signature !== 'string' ||
    typeof pack.recordCount !== 'number'
  ) {
    return failReport('Unsupported or incomplete case package format.');
  }

  // Always recompute fingerprint from the actual public key bytes rather than trusting a text field
  const actualFingerprint = await computePublicKeyFingerprint(
    pack.signer.publicKeyJwk
  );

  const chain = await verifyEvidenceChain(pack.records, {
    recordCount: pack.recordCount,
    latestHash: pack.latestHash,
  });

  const signatureValid = await verifyChainSummarySignature(
    pack.signer.publicKeyJwk,
    pack.recordCount,
    pack.latestHash,
    pack.signature
  );

  const expectedFp = options.expectedSignerFingerprint ?? '';
  const signerConfirmed =
    signatureValid && fingerprintsMatchExactly(actualFingerprint, expectedFp);

  const serverKey =
    options.configuredServerPublicKey ??
    getConfiguredTimestampConfig().serverPublicKeyRaw;

  let receiptStatus: PackageVerificationReport['receiptStatus'] = 'missing';
  let receiptMessage = 'Not yet timestamped.';

  if (pack.timestampReceipt && pack.latestHash) {
    const check = await verifyTimestampReceiptLocally(
      pack.timestampReceipt,
      pack.latestHash,
      serverKey
    );
    if (!check.configured) {
      receiptStatus = 'unverified';
      receiptMessage = check.reason;
    } else if (check.valid) {
      receiptStatus = 'valid';
      receiptMessage = check.reason;
    } else {
      receiptStatus = 'invalid';
      receiptMessage = check.reason;
    }
  }

  const removalWarning = receiptStatus === 'valid' ? null : REMOVAL_WARNING_TEXT;
  const overallValid =
    chain.valid && signatureValid && receiptStatus !== 'invalid';

  let verdict: VerificationVerdict = 'failure';
  if (chain.valid && signatureValid && receiptStatus !== 'invalid') {
    verdict =
      signerConfirmed && receiptStatus === 'valid' ? 'success' : 'warning';
  }

  return {
    verdict,
    overallValid,
    decrypted,
    chain,
    signatureValid,
    signerFingerprint: actualFingerprint,
    signerStatus: signerConfirmed ? 'confirmed' : 'unconfirmed',
    receiptStatus,
    receiptMessage,
    removalWarning,
    error: null,
  };
}

function failReport(message: string): PackageVerificationReport {
  return {
    verdict: 'failure',
    overallValid: false,
    decrypted: false,
    chain: {
      valid: false,
      firstBrokenRecordId: null,
      firstBrokenIndex: null,
      reason: message,
      recordCount: 0,
      latestHash: null,
    },
    signatureValid: false,
    signerFingerprint: '',
    signerStatus: 'unconfirmed',
    receiptStatus: 'missing',
    receiptMessage: 'Not checked.',
    removalWarning: REMOVAL_WARNING_TEXT,
    error: message,
  };
}
