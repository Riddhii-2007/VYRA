import { describe, expect, it } from 'vitest';
import {
  appendChainEntry,
  buildSealedChain,
  hashBytes,
  verifyEvidenceChain,
} from './chain';

describe('Stage 2 append-only SHA-256 evidence chain', () => {
  async function sampleChain() {
    return buildSealedChain([
      {
        id: 'rec-0001',
        entryType: 'add_message',
        targetId: 'msg-003',
        claimedAt: '2026-12-19T18:05:00+05:30',
        importedAt: '2026-12-20T09:11:00+05:30',
        payload: { text: 'First message' },
        mediaHashes: {},
      },
      {
        id: 'rec-0002',
        entryType: 'add_message',
        targetId: 'msg-008',
        claimedAt: '2026-12-20T01:12:00+05:30',
        importedAt: '2026-12-20T09:13:00+05:30',
        payload: { text: 'Second message' },
        mediaHashes: { 'sample-test-image.png': await hashBytes(new Uint8Array([1, 2, 3, 4])) },
      },
      {
        id: 'rec-0003',
        entryType: 'add_message',
        targetId: 'msg-015',
        claimedAt: '2026-12-20T08:52:00+05:30',
        importedAt: '2026-12-20T09:15:18+05:30',
        payload: { text: 'Third message' },
        mediaHashes: {},
      },
    ]);
  }

  it('verifies a valid sealed chain and supports append-only removal entries', async () => {
    const chain = await sampleChain();
    const removal = await appendChainEntry(chain, {
      id: 'rec-0004',
      entryType: 'remove_message',
      targetId: 'msg-008',
      claimedAt: null,
      importedAt: '2026-12-20T10:00:00+05:30',
      payload: { reason: 'User removed from active view' },
      mediaHashes: {},
    });
    const extended = [...chain, removal];
    const result = await verifyEvidenceChain(extended, {
      recordCount: extended.length,
      latestHash: extended[extended.length - 1]!.recordHash,
    });
    expect(result.valid).toBe(true);
    expect(result.recordCount).toBe(4);
    expect(result.firstBrokenRecordId).toBeNull();
  });

  it('leaves old record IDs and hashes unchanged when a message is removed and re-saved', async () => {
    const chain = await sampleChain();
    const originalSnapshot = chain.map((e) => ({
      id: e.id,
      sequenceIndex: e.sequenceIndex,
      previousHash: e.previousHash,
      recordHash: e.recordHash,
    }));

    const removal = await appendChainEntry(chain, {
      id: 'rec-0004',
      entryType: 'remove_message',
      targetId: 'msg-008',
      claimedAt: null,
      importedAt: '2026-12-20T10:00:00+05:30',
      payload: { reason: 'User removed from active view' },
      mediaHashes: {},
    });
    const afterRemove = [...chain, removal];

    const reAdd = await appendChainEntry(afterRemove, {
      id: 'rec-0005',
      entryType: 'add_message',
      targetId: 'msg-008',
      claimedAt: '2026-12-20T01:12:00+05:30',
      importedAt: '2026-12-20T10:02:00+05:30',
      payload: { text: 'Second message' },
      mediaHashes: {},
    });
    const afterResave = [...afterRemove, reAdd];

    // Earlier record IDs, indices, links, and hashes are completely untouched
    expect(
      afterResave.slice(0, 3).map((e) => ({
        id: e.id,
        sequenceIndex: e.sequenceIndex,
        previousHash: e.previousHash,
        recordHash: e.recordHash,
      }))
    ).toEqual(originalSnapshot);

    // New entries have new permanent IDs and chain sequentially
    expect(afterResave[3]!.id).toBe('rec-0004');
    expect(afterResave[3]!.previousHash).toBe(originalSnapshot[2]!.recordHash);
    expect(afterResave[4]!.id).toBe('rec-0005');
    expect(afterResave[4]!.previousHash).toBe(afterResave[3]!.recordHash);

    const result = await verifyEvidenceChain(afterResave, {
      recordCount: afterResave.length,
      latestHash: afterResave[4]!.recordHash,
    });
    expect(result.valid).toBe(true);
    expect(result.recordCount).toBe(5);
  });

  it('fails verification when any record is changed', async () => {
    const chain = await sampleChain();
    const tampered = chain.map((entry, idx) =>
      idx === 1 ? { ...entry, payload: { text: 'Altered message' } } : entry
    );
    const result = await verifyEvidenceChain(tampered, {
      recordCount: chain.length,
      latestHash: chain[chain.length - 1]!.recordHash,
    });
    expect(result.valid).toBe(false);
    expect(result.firstBrokenRecordId).toBe('rec-0002');
    expect(result.reason).toMatch(/altered/i);
  });

  it('fails verification when the first record is deleted', async () => {
    const chain = await sampleChain();
    const withoutFirst = chain.slice(1);
    const result = await verifyEvidenceChain(withoutFirst, {
      recordCount: chain.length,
      latestHash: chain[chain.length - 1]!.recordHash,
    });
    expect(result.valid).toBe(false);
    expect(result.firstBrokenRecordId).toBe('rec-0002');
  });

  it('fails verification when a middle record is deleted', async () => {
    const chain = await sampleChain();
    const withoutMiddle = [chain[0]!, chain[2]!];
    const result = await verifyEvidenceChain(withoutMiddle, {
      recordCount: chain.length,
      latestHash: chain[chain.length - 1]!.recordHash,
    });
    expect(result.valid).toBe(false);
    expect(result.firstBrokenRecordId).toBe('rec-0003');
  });

  it('fails verification when the last record is deleted', async () => {
    const chain = await sampleChain();
    const withoutLast = chain.slice(0, 2);
    const result = await verifyEvidenceChain(withoutLast, {
      recordCount: chain.length,
      latestHash: chain[chain.length - 1]!.recordHash,
    });
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(/record count mismatch/i);
  });

  it('fails verification when records are reordered', async () => {
    const chain = await sampleChain();
    const reordered = [chain[0]!, chain[2]!, chain[1]!];
    const result = await verifyEvidenceChain(reordered, {
      recordCount: chain.length,
      latestHash: chain[chain.length - 1]!.recordHash,
    });
    expect(result.valid).toBe(false);
    expect(result.firstBrokenRecordId).toBe('rec-0003');
  });

  it('detects single-byte changes in media file hashing', async () => {
    const chain = await sampleChain();
    const alteredHash = await hashBytes(new Uint8Array([1, 2, 3, 5]));
    expect(alteredHash).not.toBe(chain[1]!.mediaHashes['sample-test-image.png']);

    const tampered = chain.map((entry, idx) =>
      idx === 1
        ? { ...entry, mediaHashes: { 'sample-test-image.png': alteredHash } }
        : entry
    );
    const result = await verifyEvidenceChain(tampered, {
      recordCount: chain.length,
      latestHash: chain[chain.length - 1]!.recordHash,
    });
    expect(result.valid).toBe(false);
    expect(result.firstBrokenRecordId).toBe('rec-0002');
  });
});
