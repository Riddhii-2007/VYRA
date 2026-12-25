import { describe, expect, it } from 'vitest';
import { appendChainEntry, type SealedEvidenceEntry } from './chain';
import { createWriteQueue } from './writeQueue';

describe('writeQueue', () => {
  it('runs concurrent chain writes strictly sequentially with unique IDs and intact links', async () => {
    const queue = createWriteQueue();
    let chain: SealedEvidenceEntry[] = [];
    const order: string[] = [];

    const appendDelayed = (targetId: string, delayMs: number) =>
      queue.enqueue(async () => {
        const idx = chain.length;
        order.push(`start-${targetId}`);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        const entry = await appendChainEntry(chain, {
          id: `rec-${String(idx + 1).padStart(4, '0')}`,
          entryType: 'add_message',
          targetId,
          claimedAt: '2026-12-20T01:00:00+05:30',
          importedAt: '2026-12-20T09:00:00+05:30',
          payload: { targetId },
          mediaHashes: {},
        });
        chain = [...chain, entry];
        order.push(`end-${targetId}`);
        return entry;
      });

    await Promise.all([
      appendDelayed('msg-a', 25),
      appendDelayed('msg-b', 5),
      appendDelayed('msg-c', 1),
    ]);
    await queue.whenIdle();

    expect(order).toEqual([
      'start-msg-a',
      'end-msg-a',
      'start-msg-b',
      'end-msg-b',
      'start-msg-c',
      'end-msg-c',
    ]);
    expect(chain.map((e) => e.id)).toEqual(['rec-0001', 'rec-0002', 'rec-0003']);
    expect(chain[0]!.previousHash).toBeNull();
    expect(chain[1]!.previousHash).toBe(chain[0]!.recordHash);
    expect(chain[2]!.previousHash).toBe(chain[1]!.recordHash);
  });

  it('keeps processing later writes after an earlier write fails', async () => {
    const queue = createWriteQueue();
    await expect(
      queue.enqueue(async () => {
        throw new Error('disk full');
      })
    ).rejects.toThrow('disk full');

    const next = await queue.enqueue(async () => 'recovered');
    expect(next).toBe('recovered');
  });
});
