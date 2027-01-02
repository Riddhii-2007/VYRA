import { describe, expect, it } from 'vitest';
import {
  buildEvidenceChainModel,
  CHAIN_STATUS_LABELS,
} from './chainModel';
import type {
  ChainVerificationResult,
  SealedEvidenceEntry,
} from './chain-types';

function makeEntry(
  overrides: Partial<SealedEvidenceEntry> & { id: string; sequenceIndex: number }
): SealedEvidenceEntry {
  return {
    entryType: 'add_message',
    targetId: `msg-${overrides.sequenceIndex}`,
    claimedAt: '2027-01-01T10:00:00Z',
    importedAt: '2027-01-01T10:05:00Z',
    payload: { incidentId: 'case-1' },
    mediaHashes: {},
    previousHash: null,
    recordHash: `${overrides.sequenceIndex}`.repeat(64).slice(0, 64),
    ...overrides,
  };
}

describe('buildEvidenceChainModel', () => {
  it('returns an empty model when there are no sealed entries', () => {
    const model = buildEvidenceChainModel({
      sealedEntries: [],
      verification: null,
    });
    expect(model.blocks).toEqual([]);
    expect(model.totalCount).toBe(0);
    expect(model.validCount).toBe(0);
    expect(model.chainValid).toBeNull();
    expect(model.brokenAtId).toBeNull();
    expect(model.brokenReason).toBeNull();
  });

  it('sorts chronologically by sequenceIndex with deterministic ID tie-breaking', () => {
    const entries: SealedEvidenceEntry[] = [
      makeEntry({
        id: 'rec-0003',
        sequenceIndex: 2,
        previousHash: '2'.repeat(64),
        recordHash: '3'.repeat(64),
      }),
      makeEntry({
        id: 'rec-0001',
        sequenceIndex: 0,
        previousHash: null,
        recordHash: '1'.repeat(64),
      }),
      makeEntry({
        id: 'rec-0002',
        sequenceIndex: 1,
        previousHash: '1'.repeat(64),
        recordHash: '2'.repeat(64),
      }),
    ];

    const verification: ChainVerificationResult = {
      valid: true,
      firstBrokenRecordId: null,
      firstBrokenIndex: null,
      reason: null,
      recordCount: 3,
      latestHash: '3'.repeat(64),
    };

    const model = buildEvidenceChainModel({
      sealedEntries: entries,
      verification,
    });

    expect(model.blocks.map((b) => b.id)).toEqual([
      'rec-0001',
      'rec-0002',
      'rec-0003',
    ]);
    expect(model.blocks.map((b) => b.status)).toEqual([
      'verified',
      'verified',
      'verified',
    ]);
    expect(model.blocks.map((b) => b.linkedToPrevious)).toEqual([
      false,
      true,
      true,
    ]);
    expect(model.blocks.every((b) => b.position[1] === 0)).toBe(true);
    expect(model.validCount).toBe(3);
    expect(model.chainValid).toBe(true);
    expect(model.blocks[0]?.shortPreviousHash).toBe('Genesis');
  });

  it('marks all blocks unverified when verification is null', () => {
    const entries = [
      makeEntry({ id: 'rec-0001', sequenceIndex: 0, recordHash: 'a'.repeat(64) }),
      makeEntry({
        id: 'rec-0002',
        sequenceIndex: 1,
        previousHash: 'a'.repeat(64),
        recordHash: 'b'.repeat(64),
      }),
    ];

    const model = buildEvidenceChainModel({
      sealedEntries: entries,
      verification: null,
    });

    expect(model.chainValid).toBeNull();
    expect(model.validCount).toBe(0);
    expect(model.blocks.map((b) => b.status)).toEqual([
      'unverified',
      'unverified',
    ]);
    expect(model.blocks.map((b) => b.statusLabel)).toEqual([
      CHAIN_STATUS_LABELS.unverified,
      CHAIN_STATUS_LABELS.unverified,
    ]);
  });

  it('handles broken chains at the first, middle, and last record accurately', () => {
    const entries = [
      makeEntry({ id: 'rec-0001', sequenceIndex: 0, recordHash: '1'.repeat(64) }),
      makeEntry({
        id: 'rec-0002',
        sequenceIndex: 1,
        previousHash: '1'.repeat(64),
        recordHash: '2'.repeat(64),
      }),
      makeEntry({
        id: 'rec-0003',
        sequenceIndex: 2,
        previousHash: '2'.repeat(64),
        recordHash: '3'.repeat(64),
      }),
    ];

    const breakMiddle = buildEvidenceChainModel({
      sealedEntries: entries,
      verification: {
        valid: false,
        firstBrokenRecordId: 'rec-0002',
        firstBrokenIndex: 1,
        reason: 'Record hash mismatch.',
        recordCount: 3,
        latestHash: '3'.repeat(64),
      },
    });
    expect(breakMiddle.chainValid).toBe(false);
    expect(breakMiddle.brokenAtId).toBe('rec-0002');
    expect(breakMiddle.brokenReason).toBe('Record hash mismatch.');
    expect(breakMiddle.validCount).toBe(1);
    expect(breakMiddle.blocks.map((b) => b.status)).toEqual([
      'verified',
      'broken',
      'after_break',
    ]);
    expect(breakMiddle.blocks.map((b) => b.linkedToPrevious)).toEqual([
      false,
      false,
      false,
    ]);
    expect(breakMiddle.blocks[1]!.position[1]).toBeLessThan(0);
    expect(breakMiddle.blocks[2]!.position[1]).toBeLessThan(
      breakMiddle.blocks[1]!.position[1]
    );

    const breakFirst = buildEvidenceChainModel({
      sealedEntries: entries,
      verification: {
        valid: false,
        firstBrokenRecordId: null,
        firstBrokenIndex: 0,
        reason: 'First record altered.',
        recordCount: 3,
        latestHash: '3'.repeat(64),
      },
    });
    expect(breakFirst.brokenAtId).toBe('rec-0001');
    expect(breakFirst.blocks.map((b) => b.status)).toEqual([
      'broken',
      'after_break',
      'after_break',
    ]);

    const breakLast = buildEvidenceChainModel({
      sealedEntries: entries,
      verification: {
        valid: false,
        firstBrokenRecordId: 'rec-0003',
        firstBrokenIndex: 2,
        reason: 'Latest record tampered.',
        recordCount: 3,
        latestHash: '3'.repeat(64),
      },
    });
    expect(breakLast.validCount).toBe(2);
    expect(breakLast.blocks.map((b) => b.status)).toEqual([
      'verified',
      'verified',
      'broken',
    ]);
  });

  it('masks held message and held media targets under Protected View and labels private notes cleanly', () => {
    const entries = [
      makeEntry({
        id: 'rec-m1',
        sequenceIndex: 0,
        entryType: 'add_message',
        targetId: 'msg-secret-1',
      }),
      makeEntry({
        id: 'rec-r1',
        sequenceIndex: 1,
        entryType: 'remove_message',
        targetId: 'msg-secret-1',
      }),
      makeEntry({
        id: 'rec-img1',
        sequenceIndex: 2,
        entryType: 'attach_media',
        targetId: 'media-secret-2',
        mediaHashes: { 'secret-photo.png': 'f'.repeat(64) },
      }),
      makeEntry({
        id: 'rec-note',
        sequenceIndex: 3,
        entryType: 'update_note',
        targetId: 'case-note-id',
        claimedAt: null,
      }),
      makeEntry({
        id: 'rec-open',
        sequenceIndex: 4,
        entryType: 'add_message',
        targetId: 'msg-open-5',
      }),
    ];

    const model = buildEvidenceChainModel({
      sealedEntries: entries,
      verification: null,
      heldMessageIds: new Set(['msg-secret-1']),
      heldMediaIds: new Set(['media-secret-2']),
    });

    expect(model.blocks[0]?.displayTarget).toBe('Held message (Protected View)');
    expect(model.blocks[0]?.isProtected).toBe(true);
    expect(model.blocks[1]?.displayTarget).toBe('Held message (Protected View)');
    expect(model.blocks[1]?.isProtected).toBe(true);
    expect(model.blocks[2]?.displayTarget).toBe('Held image (Protected View)');
    expect(model.blocks[2]?.isProtected).toBe(true);
    expect(model.blocks[2]?.mediaHashCount).toBe(1);
    expect(model.blocks[3]?.displayTarget).toBe('Encrypted private note');
    expect(model.blocks[3]?.isProtected).toBe(false);
    expect(model.blocks[4]?.displayTarget).toBe('msg-open-5');
    expect(model.blocks[4]?.isProtected).toBe(false);
  });
});
