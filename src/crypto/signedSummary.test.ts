import { describe, expect, it } from 'vitest';
import { buildSealedChain } from './chain';
import {
  generateDeviceSigningKeyPair,
  signChainSummary,
} from './signing';
import {
  verifyStoredChainAgainstSummary,
  type StoredSignedSummary,
} from './signedSummary';

describe('signedSummary unlock verification', () => {
  async function setup() {
    const pair = await generateDeviceSigningKeyPair();
    const chain = await buildSealedChain([
      {
        id: 'rec-0001',
        entryType: 'add_message',
        targetId: 'msg-003',
        claimedAt: '2026-12-19T18:05:00+05:30',
        importedAt: '2026-12-20T09:11:00+05:30',
        payload: { text: 'One' },
        mediaHashes: {},
      },
      {
        id: 'rec-0002',
        entryType: 'add_message',
        targetId: 'msg-008',
        claimedAt: '2026-12-20T01:12:00+05:30',
        importedAt: '2026-12-20T09:13:00+05:30',
        payload: { text: 'Two' },
        mediaHashes: {},
      },
    ]);
    const latestHash = chain[chain.length - 1]!.recordHash;
    const signature = await signChainSummary(
      pair.privateKey,
      chain.length,
      latestHash
    );
    const summary: StoredSignedSummary = {
      id: 'latest',
      recordCount: chain.length,
      latestHash,
      signature,
      fingerprint: pair.fingerprint,
      signedAt: '2026-12-25T06:00:00Z',
    };
    return { pair, chain, summary };
  }

  it('passes when chain entries match the stored signed summary', async () => {
    const { pair, chain, summary } = await setup();
    const result = await verifyStoredChainAgainstSummary(
      chain,
      summary,
      pair.publicKeyJwk
    );
    expect(result.valid).toBe(true);
  });

  it('flags when chain rows exist without a stored signed summary', async () => {
    const { pair, chain } = await setup();
    const result = await verifyStoredChainAgainstSummary(
      chain,
      null,
      pair.publicKeyJwk
    );
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(/without a stored signed summary/i);
  });

  it('flags a mismatch when the last record is missing on unlock', async () => {
    const { pair, chain, summary } = await setup();
    const truncated = chain.slice(0, 1);
    const result = await verifyStoredChainAgainstSummary(
      truncated,
      summary,
      pair.publicKeyJwk
    );
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(/record count mismatch/i);
  });

  it('flags a mismatch when the stored summary was signed with a different key', async () => {
    const { pair, chain, summary } = await setup();
    const other = await generateDeviceSigningKeyPair();
    const forgedSig = await signChainSummary(
      other.privateKey,
      summary.recordCount,
      summary.latestHash
    );
    const result = await verifyStoredChainAgainstSummary(
      chain,
      { ...summary, signature: forgedSig },
      pair.publicKeyJwk
    );
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(/signature failed/i);
  });
});
