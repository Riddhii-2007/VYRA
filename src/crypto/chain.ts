import { bytesToHex, canonicalJson, utf8ToBytes } from './canonical';

export type ChainEntryType =
  | 'add_message'
  | 'remove_message'
  | 'attach_media'
  | 'update_note';

export interface SealedEvidenceEntry {
  /** Permanent ID assigned once; never reused or renumbered. */
  id: string;
  sequenceIndex: number;
  entryType: ChainEntryType;
  targetId: string;
  /** Timestamp claimed by source message/media, separate from import time. */
  claimedAt: string | null;
  /** Timestamp when VYRA recorded this entry on the user's device. */
  importedAt: string;
  payload: Record<string, unknown>;
  /** Real SHA-256 byte hashes only. Synthetic placeholders remain null. */
  mediaHashes: Record<string, string | null>;
  previousHash: string | null;
  recordHash: string;
}

export interface ChainDraftEntry {
  id: string;
  entryType: ChainEntryType;
  targetId: string;
  claimedAt: string | null;
  importedAt: string;
  payload: Record<string, unknown>;
  mediaHashes: Record<string, string | null>;
}

export interface ExpectedChainSummary {
  recordCount: number;
  latestHash: string | null;
}

export interface ChainVerificationResult {
  valid: boolean;
  firstBrokenRecordId: string | null;
  firstBrokenIndex: number | null;
  reason: string | null;
  recordCount: number;
  latestHash: string | null;
}

export async function hashBytes(
  data: ArrayBuffer | Uint8Array
): Promise<string> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return bytesToHex(new Uint8Array(digest));
}

export async function sha256Text(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', utf8ToBytes(text));
  return bytesToHex(new Uint8Array(digest));
}

export function hashableEntryFields(
  entry: Omit<SealedEvidenceEntry, 'recordHash'>
): Record<string, unknown> {
  return {
    id: entry.id,
    sequenceIndex: entry.sequenceIndex,
    entryType: entry.entryType,
    targetId: entry.targetId,
    claimedAt: entry.claimedAt,
    importedAt: entry.importedAt,
    payload: entry.payload,
    mediaHashes: entry.mediaHashes,
    previousHash: entry.previousHash,
  };
}

export async function computeRecordHash(
  entry: Omit<SealedEvidenceEntry, 'recordHash'>
): Promise<string> {
  return sha256Text(canonicalJson(hashableEntryFields(entry)));
}

export async function appendChainEntry(
  existingChain: SealedEvidenceEntry[],
  draft: ChainDraftEntry
): Promise<SealedEvidenceEntry> {
  const sequenceIndex = existingChain.length;
  const previousHash =
    sequenceIndex === 0 ? null : existingChain[sequenceIndex - 1]!.recordHash;
  const unsigned: Omit<SealedEvidenceEntry, 'recordHash'> = {
    id: draft.id,
    sequenceIndex,
    entryType: draft.entryType,
    targetId: draft.targetId,
    claimedAt: draft.claimedAt,
    importedAt: draft.importedAt,
    payload: draft.payload,
    mediaHashes: draft.mediaHashes,
    previousHash,
  };
  const recordHash = await computeRecordHash(unsigned);
  return { ...unsigned, recordHash };
}

export async function buildSealedChain(
  drafts: ChainDraftEntry[]
): Promise<SealedEvidenceEntry[]> {
  const chain: SealedEvidenceEntry[] = [];
  for (const draft of drafts) {
    chain.push(await appendChainEntry(chain, draft));
  }
  return chain;
}

export async function verifyEvidenceChain(
  chain: SealedEvidenceEntry[],
  expectedSummary?: ExpectedChainSummary
): Promise<ChainVerificationResult> {
  let previousHash: string | null = null;
  const seenIds = new Set<string>();

  for (let i = 0; i < chain.length; i++) {
    const entry = chain[i]!;

    if (seenIds.has(entry.id)) {
      return {
        valid: false,
        firstBrokenRecordId: entry.id,
        firstBrokenIndex: i,
        reason: `Duplicate permanent record ID (${entry.id}) at position ${i}.`,
        recordCount: chain.length,
        latestHash: chain.length > 0 ? chain[chain.length - 1]!.recordHash : null,
      };
    }
    seenIds.add(entry.id);

    if (entry.sequenceIndex !== i) {
      return {
        valid: false,
        firstBrokenRecordId: entry.id,
        firstBrokenIndex: i,
        reason: `Record order mismatch: expected index ${i}, found ${entry.sequenceIndex}. A record may have been deleted or reordered.`,
        recordCount: chain.length,
        latestHash: chain.length > 0 ? chain[chain.length - 1]!.recordHash : null,
      };
    }

    if (entry.previousHash !== previousHash) {
      return {
        valid: false,
        firstBrokenRecordId: entry.id,
        firstBrokenIndex: i,
        reason:
          i === 0
            ? 'First record does not start with an empty previous link. An earlier record may have been deleted.'
            : 'Previous record link does not match the preceding hash. A record may have been deleted, reordered, or altered.',
        recordCount: chain.length,
        latestHash: chain.length > 0 ? chain[chain.length - 1]!.recordHash : null,
      };
    }

    const recomputed = await computeRecordHash({
      id: entry.id,
      sequenceIndex: entry.sequenceIndex,
      entryType: entry.entryType,
      targetId: entry.targetId,
      claimedAt: entry.claimedAt,
      importedAt: entry.importedAt,
      payload: entry.payload,
      mediaHashes: entry.mediaHashes,
      previousHash: entry.previousHash,
    });

    if (recomputed !== entry.recordHash) {
      return {
        valid: false,
        firstBrokenRecordId: entry.id,
        firstBrokenIndex: i,
        reason: `Record ${entry.id} hash does not match its contents. This record was altered after sealing.`,
        recordCount: chain.length,
        latestHash: chain.length > 0 ? chain[chain.length - 1]!.recordHash : null,
      };
    }

    previousHash = entry.recordHash;
  }

  const latestHash =
    chain.length > 0 ? chain[chain.length - 1]!.recordHash : null;

  if (expectedSummary) {
    if (chain.length !== expectedSummary.recordCount) {
      return {
        valid: false,
        firstBrokenRecordId:
          chain.length > 0 ? chain[chain.length - 1]!.id : null,
        firstBrokenIndex: chain.length,
        reason: `Record count mismatch: signed summary expects ${expectedSummary.recordCount} records, found ${chain.length}. One or more records (possibly the last record) were removed or appended without signing.`,
        recordCount: chain.length,
        latestHash,
      };
    }

    if (latestHash !== expectedSummary.latestHash) {
      return {
        valid: false,
        firstBrokenRecordId:
          chain.length > 0 ? chain[chain.length - 1]!.id : null,
        firstBrokenIndex: chain.length > 0 ? chain.length - 1 : 0,
        reason:
          'Latest chain hash does not match the signed summary. The end of the chain may have been replaced or truncated.',
        recordCount: chain.length,
        latestHash,
      };
    }
  }

  return {
    valid: true,
    firstBrokenRecordId: null,
    firstBrokenIndex: null,
    reason: null,
    recordCount: chain.length,
    latestHash,
  };
}
