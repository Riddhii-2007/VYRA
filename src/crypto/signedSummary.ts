import {
  verifyEvidenceChain,
  type ChainVerificationResult,
  type SealedEvidenceEntry,
} from './chain';
import {
  computePublicKeyFingerprint,
  fingerprintsMatchExactly,
  verifyChainSummarySignature,
} from './signing';

export interface StoredSignedSummary {
  id: 'latest';
  recordCount: number;
  latestHash: string | null;
  signature: string;
  fingerprint: string;
  signedAt: string;
}

/**
 * Verifies unlocked chain entries against the locally stored signed summary.
 * If chain rows exist without a signed summary, flags the issue and never
 * creates one silently.
 */
export async function verifyStoredChainAgainstSummary(
  entries: SealedEvidenceEntry[],
  summary: StoredSignedSummary | null,
  devicePublicKeyJwk: JsonWebKey
): Promise<ChainVerificationResult> {
  if (entries.length === 0 && !summary) {
    return {
      valid: true,
      firstBrokenRecordId: null,
      firstBrokenIndex: null,
      reason: null,
      recordCount: 0,
      latestHash: null,
    };
  }

  if (entries.length > 0 && !summary) {
    return {
      valid: false,
      firstBrokenRecordId: null,
      firstBrokenIndex: null,
      reason:
        'Chain records exist without a stored signed summary. Earlier tampering or removal cannot be ruled out.',
      recordCount: entries.length,
      latestHash: entries[entries.length - 1]!.recordHash,
    };
  }

  if (!summary) {
    return {
      valid: true,
      firstBrokenRecordId: null,
      firstBrokenIndex: null,
      reason: null,
      recordCount: 0,
      latestHash: null,
    };
  }

  const chainCheck = await verifyEvidenceChain(entries, {
    recordCount: summary.recordCount,
    latestHash: summary.latestHash,
  });
  if (!chainCheck.valid) {
    return chainCheck;
  }

  const actualFp = await computePublicKeyFingerprint(devicePublicKeyJwk);
  if (!fingerprintsMatchExactly(actualFp, summary.fingerprint)) {
    return {
      valid: false,
      firstBrokenRecordId:
        entries.length > 0 ? entries[entries.length - 1]!.id : null,
      firstBrokenIndex: entries.length > 0 ? entries.length - 1 : 0,
      reason:
        'Stored signed summary fingerprint does not match this device signing key.',
      recordCount: entries.length,
      latestHash: chainCheck.latestHash,
    };
  }

  const sigValid = await verifyChainSummarySignature(
    devicePublicKeyJwk,
    summary.recordCount,
    summary.latestHash,
    summary.signature
  );
  if (!sigValid) {
    return {
      valid: false,
      firstBrokenRecordId:
        entries.length > 0 ? entries[entries.length - 1]!.id : null,
      firstBrokenIndex: entries.length > 0 ? entries.length - 1 : 0,
      reason: 'Stored signed summary signature failed verification.',
      recordCount: entries.length,
      latestHash: chainCheck.latestHash,
    };
  }

  return chainCheck;
}
