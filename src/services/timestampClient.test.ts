import { describe, expect, it, vi } from 'vitest';
import { bytesToBase64, utf8ToBytes } from '../crypto/canonical';
import {
  requestChainTimestamp,
  verifyTimestampReceiptLocally,
} from './timestampClient';

describe('timestampClient', () => {
  const hash = 'b'.repeat(64);

  it('sends ONLY the chain SHA-256 hash to POST /timestamp', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        hash,
        serverTime: '2026-12-25T06:00:00Z',
        signature: bytesToBase64(new Uint8Array(64)),
        algorithm: 'ECDSA-P256-SHA256-P1363',
      }),
    });

    const result = await requestChainTimestamp(
      hash,
      'http://127.0.0.1:8000',
      fetchMock as unknown as typeof fetch
    );
    expect(result.status).toBe('timestamped');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0]!;
    expect(JSON.parse(init.body)).toEqual({ hash });
  });

  it('returns not_timestamped cleanly when server is offline', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('Network down'));
    const result = await requestChainTimestamp(
      hash,
      'http://127.0.0.1:8000',
      fetchMock as unknown as typeof fetch
    );
    expect(result.status).toBe('not_timestamped');
    expect(result.receipt).toBeNull();
    expect(result.error).toMatch(/Not yet timestamped/i);
  });

  it('verifies a receipt strictly against the configured app server public key', async () => {
    const serverPair = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify']
    );
    const wrongPair = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify']
    );

    const serverPubJwk = await crypto.subtle.exportKey('jwk', serverPair.publicKey);
    const wrongPubJwk = await crypto.subtle.exportKey('jwk', wrongPair.publicKey);
    const serverTime = '2026-12-25T06:00:00Z';
    const sig = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      serverPair.privateKey,
      utf8ToBytes(`${hash}|${serverTime}`)
    );
    const receipt = {
      hash,
      serverTime,
      signature: bytesToBase64(new Uint8Array(sig)),
      algorithm: 'ECDSA-P256-SHA256-P1363' as const,
    };

    const unconfigured = await verifyTimestampReceiptLocally(receipt, hash, '');
    expect(unconfigured.valid).toBe(false);
    expect(unconfigured.configured).toBe(false);

    const matched = await verifyTimestampReceiptLocally(
      receipt,
      hash,
      JSON.stringify(serverPubJwk)
    );
    expect(matched.valid).toBe(true);

    const wrongKey = await verifyTimestampReceiptLocally(
      receipt,
      hash,
      JSON.stringify(wrongPubJwk)
    );
    expect(wrongKey.valid).toBe(false);
  });
});
