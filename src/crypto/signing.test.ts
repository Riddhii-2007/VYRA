import { describe, expect, it } from 'vitest';
import { bytesToBase64, utf8ToBytes } from './canonical';
import { buildSealedChain } from './chain';
import {
  REMOVAL_WARNING_TEXT,
  createSignedCasePack,
  exportEncryptedCasePack,
  verifyCasePackJson,
} from './package';
import { generateDeviceSigningKeyPair } from './signing';
import {
  MIN_NEW_PASSPHRASE_LENGTH,
  PBKDF2_ITERATIONS,
  encryptExportPackage,
} from './vault';

describe('Stage 2 signing, verifier verdicts, note privacy, and passphrase rules', () => {
  it('uses PBKDF2-SHA256 with 600000 iterations, 12-char min, and non-extractable device key', async () => {
    expect(PBKDF2_ITERATIONS).toBe(600_000);
    expect(MIN_NEW_PASSPHRASE_LENGTH).toBe(12);
    const pair = await generateDeviceSigningKeyPair();
    expect(pair.privateKey.extractable).toBe(false);

    await expect(
      encryptExportPackage({ ok: true }, 'short11char', 100_000)
    ).rejects.toThrow(/12 characters/i);
  });

  it('returns success ONLY for valid chain + confirmed signer + valid receipt, warning when incomplete, failure when broken', async () => {
    const signer = await generateDeviceSigningKeyPair();
    const otherSigner = await generateDeviceSigningKeyPair();
    const serverPair = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify']
    );
    const serverPubJwk = JSON.stringify(
      await crypto.subtle.exportKey('jwk', serverPair.publicKey)
    );

    const chain = await buildSealedChain([
      {
        id: 'rec-0001',
        entryType: 'add_message',
        targetId: 'msg-003',
        claimedAt: '2026-12-19T18:05:00+05:30',
        importedAt: '2026-12-20T09:11:00+05:30',
        payload: { text: 'Test record' },
        mediaHashes: {},
      },
    ]);
    const latestHash = chain[0]!.recordHash;
    const serverTime = '2026-12-25T06:00:00Z';
    const rawSig = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      serverPair.privateKey,
      utf8ToBytes(`${latestHash}|${serverTime}`)
    );
    const validReceipt = {
      hash: latestHash,
      serverTime,
      signature: bytesToBase64(new Uint8Array(rawSig)),
      algorithm: 'ECDSA-P256-SHA256-P1363' as const,
    };

    // Valid chain + confirmed signer + valid receipt => success
    const fullPack = await createSignedCasePack(chain, signer, validReceipt);
    const successReport = await verifyCasePackJson(JSON.stringify(fullPack), {
      expectedSignerFingerprint: signer.fingerprint,
      configuredServerPublicKey: serverPubJwk,
    });
    expect(successReport.verdict).toBe('success');
    expect(successReport.signerStatus).toBe('confirmed');
    expect(successReport.receiptStatus).toBe('valid');
    expect(successReport.removalWarning).toBeNull();

    // Missing receipt => warning
    const noReceiptPack = await createSignedCasePack(chain, signer, null);
    const warnNoReceipt = await verifyCasePackJson(JSON.stringify(noReceiptPack), {
      expectedSignerFingerprint: signer.fingerprint,
      configuredServerPublicKey: serverPubJwk,
    });
    expect(warnNoReceipt.verdict).toBe('warning');
    expect(warnNoReceipt.removalWarning).toBe(REMOVAL_WARNING_TEXT);

    // Unconfirmed signer (re-signed with different key) => warning
    const resigned = await createSignedCasePack(chain, otherSigner, validReceipt);
    const warnSigner = await verifyCasePackJson(JSON.stringify(resigned), {
      expectedSignerFingerprint: signer.fingerprint,
      configuredServerPublicKey: serverPubJwk,
    });
    expect(warnSigner.verdict).toBe('warning');
    expect(warnSigner.signerStatus).toBe('unconfirmed');

    // Invalid receipt => failure
    const badReceiptPack = await createSignedCasePack(chain, signer, {
      ...validReceipt,
      serverTime: '2099-01-01T00:00:00Z',
    });
    const failReceipt = await verifyCasePackJson(JSON.stringify(badReceiptPack), {
      expectedSignerFingerprint: signer.fingerprint,
      configuredServerPublicKey: serverPubJwk,
    });
    expect(failReceipt.verdict).toBe('failure');
    expect(failReceipt.receiptStatus).toBe('invalid');

    // Bad package signature => failure
    const badSigReport = await verifyCasePackJson(
      JSON.stringify({ ...fullPack, recordCount: 2 }),
      {
        expectedSignerFingerprint: signer.fingerprint,
        configuredServerPublicKey: serverPubJwk,
      }
    );
    expect(badSigReport.verdict).toBe('failure');
    expect(badSigReport.signatureValid).toBe(false);
  });

  it('excludes private note text and encrypts exports with a >=12-char passphrase', async () => {
    const signer = await generateDeviceSigningKeyPair();
    const chain = await buildSealedChain([
      {
        id: 'rec-0001',
        entryType: 'add_message',
        targetId: 'msg-003',
        claimedAt: '2026-12-19T18:05:00+05:30',
        importedAt: '2026-12-20T09:11:00+05:30',
        payload: { text: 'Message body only' },
        mediaHashes: {},
      },
    ]);

    const pack = await createSignedCasePack(chain, signer, null);
    expect(JSON.stringify(pack)).not.toContain('userNote');

    const envelope = await exportEncryptedCasePack(
      chain,
      signer,
      null,
      'strong-export-passphrase-123',
      100_000
    );
    const serialized = JSON.stringify(envelope);
    expect(serialized).not.toContain('Message body only');

    const badPass = await verifyCasePackJson(serialized, {
      exportPassphrase: 'wrong-passphrase-123',
      expectedSignerFingerprint: signer.fingerprint,
    });
    expect(badPass.verdict).toBe('failure');
    expect(badPass.decrypted).toBe(false);

    const goodPass = await verifyCasePackJson(serialized, {
      exportPassphrase: 'strong-export-passphrase-123',
      expectedSignerFingerprint: signer.fingerprint,
    });
    expect(goodPass.verdict).toBe('warning'); // no timestamp receipt attached
    expect(goodPass.decrypted).toBe(true);
    expect(goodPass.signerStatus).toBe('confirmed');
  });
});
