import type { ChainEntryType } from './chain';
import type {
  ChainVerificationResult,
  SealedEvidenceEntry,
} from './chain-types';

export type ChainBlockStatus =
  | 'verified'
  | 'broken'
  | 'after_break'
  | 'unverified';

export const CHAIN_STATUS_LABELS: Record<ChainBlockStatus, string> = {
  verified: 'Verified',
  broken: 'Broken at this record',
  after_break: 'After break (unverified)',
  unverified: 'Not verified yet',
};

export const CHAIN_ENTRY_TYPE_LABELS: Record<ChainEntryType, string> = {
  add_message: 'Added message',
  remove_message: 'Removal recorded',
  attach_media: 'Attached media',
  update_note: 'Private note updated',
};

export interface EvidenceChainBlock {
  id: string;
  sequenceIndex: number;
  entryType: ChainEntryType;
  typeLabel: string;
  targetId: string;
  displayTarget: string;
  claimedAt: string | null;
  importedAt: string;
  previousHash: string | null;
  recordHash: string;
  shortRecordHash: string;
  shortPreviousHash: string;
  status: ChainBlockStatus;
  statusLabel: string;
  /** True when the block is visibly connected to the previous block in sequence. */
  linkedToPrevious: boolean;
  /** True when the record references a message or media currently held in Protected View. */
  isProtected: boolean;
  /** Compact media-hash count (never exposes held filenames in block labels). */
  mediaHashCount: number;
  position: [number, number, number];
}

export interface EvidenceChainModel {
  blocks: EvidenceChainBlock[];
  totalCount: number;
  validCount: number;
  brokenAtId: string | null;
  brokenAtIndex: number | null;
  chainValid: boolean | null;
  brokenReason: string | null;
}

function shorten(hash: string | null): string {
  if (!hash) {
    return 'Genesis';
  }
  if (hash.length <= 14) {
    return hash;
  }
  return `${hash.slice(0, 8)}…${hash.slice(-4)}`;
}

/**
 * Maps real `SealedEvidenceEntry[]` and `ChainVerificationResult` into the
 * chronological block model shared by both `EvidenceChain3D` and the
 * accessible 2D alternative. Never fabricates entries or verification states,
 * and never exposes raw message text or held filenames.
 */
export function buildEvidenceChainModel(params: {
  sealedEntries: readonly SealedEvidenceEntry[];
  verification: ChainVerificationResult | null;
  heldMessageIds?: ReadonlySet<string>;
  heldMediaIds?: ReadonlySet<string>;
}): EvidenceChainModel {
  const { sealedEntries, verification, heldMessageIds, heldMediaIds } = params;
  const sorted = [...sealedEntries].sort((a, b) => {
    if (a.sequenceIndex !== b.sequenceIndex) {
      return a.sequenceIndex - b.sequenceIndex;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  // Identify exact break position ONLY from a real failed verification result.
  let brokenIdxPos = -1;
  if (verification && !verification.valid) {
    if (verification.firstBrokenRecordId) {
      brokenIdxPos = sorted.findIndex(
        (e) => e.id === verification.firstBrokenRecordId
      );
    }
    if (brokenIdxPos === -1 && verification.firstBrokenIndex !== null) {
      brokenIdxPos = sorted.findIndex(
        (e) => e.sequenceIndex === verification.firstBrokenIndex
      );
    }
    if (brokenIdxPos === -1 && sorted.length > 0) {
      brokenIdxPos = 0;
    }
  }

  const spacing = 2.6;
  const halfWidth = ((Math.max(1, sorted.length) - 1) * spacing) / 2;
  let validCount = 0;

  const blocks: EvidenceChainBlock[] = sorted.map((entry, idx) => {
    let status: ChainBlockStatus;
    if (!verification) {
      status = 'unverified';
    } else if (verification.valid) {
      status = 'verified';
      validCount += 1;
    } else if (idx < brokenIdxPos) {
      status = 'verified';
      validCount += 1;
    } else if (idx === brokenIdxPos) {
      status = 'broken';
    } else {
      status = 'after_break';
    }

    const isProtected =
      (entry.entryType === 'add_message' ||
        entry.entryType === 'remove_message')
        ? Boolean(heldMessageIds?.has(entry.targetId))
        : entry.entryType === 'attach_media'
          ? Boolean(heldMediaIds?.has(entry.targetId))
          : false;

    const displayTarget = isProtected
      ? entry.entryType === 'attach_media'
        ? 'Held image (Protected View)'
        : 'Held message (Protected View)'
      : entry.entryType === 'update_note'
        ? 'Encrypted private note'
        : entry.targetId;

    const linkedToPrevious =
      idx > 0 && status !== 'broken' && status !== 'after_break';

    // Visually offset broken and downstream blocks so the break is unmistakable.
    const yOffset =
      status === 'broken' ? -0.55 : status === 'after_break' ? -0.95 : 0;
    const xPos = idx * spacing - halfWidth + (brokenIdxPos !== -1 && idx >= brokenIdxPos ? 0.65 : 0);

    return {
      id: entry.id,
      sequenceIndex: entry.sequenceIndex,
      entryType: entry.entryType,
      typeLabel: CHAIN_ENTRY_TYPE_LABELS[entry.entryType],
      targetId: entry.targetId,
      displayTarget,
      claimedAt: entry.claimedAt,
      importedAt: entry.importedAt,
      previousHash: entry.previousHash,
      recordHash: entry.recordHash,
      shortRecordHash: shorten(entry.recordHash),
      shortPreviousHash: shorten(entry.previousHash),
      status,
      statusLabel: CHAIN_STATUS_LABELS[status],
      linkedToPrevious,
      isProtected,
      mediaHashCount: Object.keys(entry.mediaHashes).length,
      position: [xPos, yOffset, 0],
    };
  });

  return {
    blocks,
    totalCount: blocks.length,
    validCount,
    brokenAtId:
      brokenIdxPos >= 0 ? blocks[brokenIdxPos]?.id ?? null : verification?.firstBrokenRecordId ?? null,
    brokenAtIndex:
      brokenIdxPos >= 0
        ? blocks[brokenIdxPos]?.sequenceIndex ?? null
        : verification?.firstBrokenIndex ?? null,
    chainValid: verification ? verification.valid : null,
    brokenReason: verification && !verification.valid ? verification.reason : null,
  };
}
