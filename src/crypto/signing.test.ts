import { describe, expect, it } from 'vitest';
import { buildSealedChain } from './chain';
import {
  REMOVAL_WARNING_TEXT,
  createSignedCasePack,
  exportEncryptedCasePack,
  verifyCasePackJson,
} from './package';
import { generateDeviceSigningKeyPair } from './signing';
import { PBKDF2_ITERATIONS } from './vault';

describe('Stage 2 signing, signer confirmation, and encrypted exports', () => {
  it('uses PBKDF2-SHA256 with 600000 iterations and keeps device key non-extractable', async () => {
    expect(PBKDF2_ITERATIONS).toBe(600_000);
    const pair = await generateDeviceSigningKeyPair();
    expect(pair.privateKey.extractable).toBe(false);
  });

  it('confirms signer only on exact expected fingerprint match and flags re-signing with a different key', async () => {
    const originalSigner = await generateDeviceSigningKeyPair();
    const differentSigner = await generateDeviceSigningKeyPair();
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

    const pack = await createSignedCasePack(chain, originalSigner, null);
    const raw = JSON.stringify(pack);

    // Without expected fingerprint: never trusted automatically
    const unconfirmed = await verifyCasePackJson(raw, {
      expectedSignerFingerprint: '',
    });
    expect(unconfirmed.overallValid).toBe(true);
    expect(unconfirmed.signerStatus).toBe('unconfirmed');
    expect(unconfirmed.removalWarning).toBe(REMOVAL_WARNING_TEXT);

    // Exact match: confirmed
    const confirmed = await verifyCasePackJson(raw, {
      expectedSignerFingerprint: originalSigner.fingerprint,
    });
    expect(confirmed.overallValid).toBe(true);
    expect(confirmed.signerStatus).toBe('confirmed');

    // Re-signed with a different key: fails expected signer confirmation
    const resignedPack = await createSignedCasePack(chain, differentSigner, null);
    const resignedReport = await verifyCasePackJson(
      JSON.stringify(resignedPack),
      { expectedSignerFingerprint: originalSigner.fingerprint }
    );
    expect(resignedReport.signatureValid).toBe(true);
    expect(resignedReport.signerStatus).toBe('unconfirmed');
    expect(resignedReport.signerFingerprint).toBe(differentSigner.fingerprint);
  });

  it('fails verification when record count or signature is altered', async () => {
    const signer = await generateDeviceSigningKeyPair();
    const chain = await buildSealedChain([
      {
        id: 'rec-0001',
        entryType: 'add_message',
        targetId: 'msg-003',
        claimedAt: '2026-12-19T18:05:00+05:30',
        importedAt: '2026-12-20T09:11:00+05:30',
        payload: { text: 'Original' },
        mediaHashes: {},
      },
    ]);
    const pack = await createSignedCasePack(chain, signer, null);
    const altered = { ...pack, recordCount: 2 };
    const report = await verifyCasePackJson(JSON.stringify(altered), {
      expectedSignerFingerprint: signer.fingerprint,
    });
    expect(report.overallValid).toBe(false);
    expect(report.chain.valid).toBe(false);
    expect(report.signatureValid).toBe(false);
  });

  it('encrypts exports by default with a separate passphrase and rejects wrong passphrase', async () => {
    const signer = await generateDeviceSigningKeyPair();
    const chain = await buildSealedChain([
      {
        id: 'rec-0001',
        entryType: 'add_message',
        targetId: 'msg-003',
        claimedAt: '2026-12-19T18:05:00+05:30',
        importedAt: '2026-12-20T09:11:00+05:30',
        payload: { text: 'Private text never visible in ciphertext' },
        mediaHashes: {},
      },
    ]);

    // Use 100k iterations only in unit test speed check; production default is 600000
    const envelope = await exportEncryptedCasePack(
      chain,
      signer,
      null,
      'export-secret-99',
      100_000
    );
    const serialized = JSON.stringify(envelope);
    expect(serialized).not.toContain('Private text never visible');

    const badPass = await verifyCasePackJson(serialized, {
      exportPassphrase: 'wrong-passphrase',
      expectedSignerFingerprint: signer.fingerprint,
    });
    expect(badPass.overallValid).toBe(false);
    expect(badPass.decrypted).toBe(false);

    const goodPass = await verifyCasePackJson(serialized, {
      exportPassphrase: 'export-secret-99',
      expectedSignerFingerprint: signer.fingerprint,
    });
    expect(goodPass.overallValid).toBe(true);
    expect(goodPass.decrypted).toBe(true);
    expect(goodPass.signerStatus).toBe('confirmed');
  });
});
