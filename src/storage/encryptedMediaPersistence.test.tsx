import 'fake-indexeddb/auto';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { appendChainEntry, hashBytes, verifyEvidenceChain } from '../crypto/chain';
import { DEMO_ACCOUNTS, DEMO_INCIDENTS, DEMO_MESSAGES } from '../data/demoData';
import { EvidenceScreen } from '../screens/EvidenceScreen';
import {
  buildPersistedCaseState,
  commitCaseWriteTransaction,
  encryptMediaBlobRow,
  getRawEncryptedMediaBlob,
  initializeVault,
  listEncryptedMediaBlobIdsForCase,
  loadAndVerifyEncryptedMediaBlob,
  loadEncryptedCaseState,
  loadEncryptedChainEntries,
  resetLocalVault,
  unlockVault,
} from './evidenceDb';
import type { EvidenceRecord } from '../types/domain';

const VAULT_PASS = 'encrypted-img-vault-passphrase-2027';
const WRONG_PASS = 'wrong-vault-passphrase-2027';

// Valid JPEG magic bytes + recognizable ASCII marker to verify plaintext never hits IndexedDB.
const SECRET_MARKER = 'VYRA-RAW-IMAGE-SECRET-BYTES-XYZ';
const SAMPLE_JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46,
  ...new TextEncoder().encode(SECRET_MARKER),
]);

describe('Encrypted persistence of imported Telegram image evidence', () => {
  beforeEach(async () => {
    window.location.hash = '';
    localStorage.clear();
    sessionStorage.clear();
    await resetLocalVault();
  });

  it('encrypts bytes in IndexedDB (no plaintext stored), verifies SHA-256 on reopen, and blocks wrong key, tampered ciphertext, tampered hash, and wrong case', async () => {
    const { key, signingKeyPair } = await initializeVault(VAULT_PASS);
    const { key: wrongKey } = await (async () => {
      const salt = btoa('0123456789abcdef');
      const { deriveAesKey } = await import('../crypto/vault');
      return { key: await deriveAesKey(WRONG_PASS, salt, 600_000, 12) };
    })();

    const sha256 = await hashBytes(SAMPLE_JPEG);
    const mediaId = 'media-tg-900-1';
    const caseA = DEMO_INCIDENTS[0]!.id;
    const caseB = 'case-other-isolated';
    const now = '2027-01-01T15:00:00Z';

    const blobRow = await encryptMediaBlobRow(key, {
      id: mediaId,
      incidentId: caseA,
      fileName: 'telegram_photo_1.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: SAMPLE_JPEG.byteLength,
      sha256,
      importedAt: now,
      provenanceLevel: 'IMPORTED_EXPORT',
      bytes: SAMPLE_JPEG,
    });

    const entry = await appendChainEntry([], {
      id: 'rec-0001',
      entryType: 'attach_media',
      targetId: mediaId,
      claimedAt: null,
      importedAt: now,
      payload: {
        incidentId: caseA,
        fileName: 'telegram_photo_1.jpg',
        sizeBytes: SAMPLE_JPEG.byteLength,
        mimeType: 'image/jpeg',
        provenanceLevel: 'IMPORTED_EXPORT',
      },
      mediaHashes: { 'telegram_photo_1.jpg': sha256 },
    });

    const nextCase = { ...DEMO_INCIDENTS[0]!, mediaIds: [mediaId], updatedAt: now };
    await commitCaseWriteTransaction(
      key,
      signingKeyPair,
      buildPersistedCaseState(
        [nextCase],
        caseA,
        {
          [mediaId]: {
            fileName: 'telegram_photo_1.jpg',
            sizeBytes: SAMPLE_JPEG.byteLength,
            sha256,
            attachedAt: now,
            incidentId: caseA,
            provenanceLevel: 'IMPORTED_EXPORT',
            hasEncryptedBlob: true,
          },
        },
        {},
        {}
      ),
      [entry],
      1,
      entry.recordHash,
      blobRow
    );

    // 1. Raw row in IndexedDB contains ONLY ciphertext (zero plaintext marker or JPEG header)
    const rawStored = await getRawEncryptedMediaBlob(mediaId);
    expect(rawStored).not.toBeNull();
    const cipherTextStr = new TextDecoder('latin1').decode(rawStored!.ciphertext);
    expect(cipherTextStr).not.toContain(SECRET_MARKER);
    expect(new Uint8Array(rawStored!.ciphertext).slice(0, 3)).not.toEqual(
      SAMPLE_JPEG.slice(0, 3)
    );
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);

    // 2. Chain record holds metadata + SHA-256 only, zero plaintext image bytes
    const entries = await loadEncryptedChainEntries(key);
    expect(JSON.stringify(entries)).not.toContain(SECRET_MARKER);
    expect((await verifyEvidenceChain(entries)).valid).toBe(true);

    // 3. Simulated refresh + unlock decrypts offline and verifies SHA-256
    const unlocked = await unlockVault(VAULT_PASS);
    const ok = await loadAndVerifyEncryptedMediaBlob(
      unlocked.key,
      mediaId,
      caseA,
      sha256
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.bytes).toEqual(SAMPLE_JPEG);
      expect(ok.sha256).toBe(sha256);
      expect(ok.provenanceLevel).toBe('IMPORTED_EXPORT');
      expect(ok.mimeType).toBe('image/jpeg');
    }

    // 4. Case isolation: Case B cannot list or decrypt Case A's image
    expect((await listEncryptedMediaBlobIdsForCase(caseA)).has(mediaId)).toBe(true);
    expect((await listEncryptedMediaBlobIdsForCase(caseB)).has(mediaId)).toBe(false);
    const wrongCase = await loadAndVerifyEncryptedMediaBlob(
      unlocked.key,
      mediaId,
      caseB,
      sha256
    );
    expect(wrongCase.ok).toBe(false);
    if (!wrongCase.ok) {
      expect(wrongCase.reason).toBe('wrong_case');
    }

    // 5. Wrong vault key fails decryption cleanly
    const badKey = await loadAndVerifyEncryptedMediaBlob(
      wrongKey,
      mediaId,
      caseA,
      sha256
    );
    expect(badKey.ok).toBe(false);
    if (!badKey.ok) {
      expect(badKey.reason).toBe('decrypt_failed');
    }

    // 6. Mismatched expected SHA-256 fingerprint is rejected as integrity failure
    const badHash = await loadAndVerifyEncryptedMediaBlob(
      unlocked.key,
      mediaId,
      caseA,
      '0'.repeat(64)
    );
    expect(badHash.ok).toBe(false);
    if (!badHash.ok) {
      expect(badHash.reason).toBe('integrity_failed');
    }

    // 7. Tampered ciphertext fails AES-GCM authentication
    const tamperedBytes = new Uint8Array(rawStored!.ciphertext.slice(0));
    tamperedBytes[0] = (tamperedBytes[0]! ^ 0xff) & 0xff;
    const { default: Dexie } = await import('dexie');
    const db = new Dexie('vyra_evidence_vault');
    await db.open();
    await db.table('mediaBlobs').put({ ...rawStored!, ciphertext: tamperedBytes.buffer });
    db.close();

    const tampered = await loadAndVerifyEncryptedMediaBlob(
      unlocked.key,
      mediaId,
      caseA,
      sha256
    );
    expect(tampered.ok).toBe(false);
    if (!tampered.ok) {
      expect(tampered.reason).toBe('decrypt_failed');
    }
  });

  it('rolls back cleanly if an atomic media transaction fails (zero partial state)', async () => {
    const { key, signingKeyPair } = await initializeVault(VAULT_PASS);
    const sha256 = await hashBytes(SAMPLE_JPEG);
    const blobRow = await encryptMediaBlobRow(key, {
      id: 'media-rollback-1',
      incidentId: DEMO_INCIDENTS[0]!.id,
      fileName: 'rollback.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: SAMPLE_JPEG.byteLength,
      sha256,
      importedAt: '2027-01-01T15:00:00Z',
      provenanceLevel: 'IMPORTED_EXPORT',
      bytes: SAMPLE_JPEG,
    });
    const entry = await appendChainEntry([], {
      id: 'rec-0001',
      entryType: 'attach_media',
      targetId: 'media-rollback-1',
      claimedAt: null,
      importedAt: '2027-01-01T15:00:00Z',
      payload: { incidentId: DEMO_INCIDENTS[0]!.id, fileName: 'rollback.jpg' },
      mediaHashes: { 'rollback.jpg': sha256 },
    });

    // Seed rec-0001 once so the second bulkAdd collides on duplicate primary key inside the tx.
    await commitCaseWriteTransaction(
      key,
      signingKeyPair,
      buildPersistedCaseState([DEMO_INCIDENTS[0]!], DEMO_INCIDENTS[0]!.id, {}, {}, {}),
      [entry],
      1,
      entry.recordHash
    );

    const beforeState = await loadEncryptedCaseState(key);
    await expect(
      commitCaseWriteTransaction(
        key,
        signingKeyPair,
        buildPersistedCaseState(
          [DEMO_INCIDENTS[0]!],
          DEMO_INCIDENTS[0]!.id,
          {
            'media-rollback-1': {
              fileName: 'rollback.jpg',
              sizeBytes: SAMPLE_JPEG.byteLength,
              sha256,
              attachedAt: '2027-01-01T15:00:00Z',
              incidentId: DEMO_INCIDENTS[0]!.id,
              provenanceLevel: 'IMPORTED_EXPORT',
              hasEncryptedBlob: true,
            },
          },
          {},
          {}
        ),
        [entry], // triggers ConstraintError inside transaction
        2,
        entry.recordHash,
        blobRow
      )
    ).rejects.toThrow();

    // Neither mediaBlobs nor caseState was partially saved.
    expect(await getRawEncryptedMediaBlob('media-rollback-1')).toBeNull();
    expect(await loadEncryptedCaseState(key)).toEqual(beforeState);
    expect(await loadEncryptedChainEntries(key)).toHaveLength(1);
  });

  it('distinguishes available, fingerprint-only, and integrity-failed media states in EvidenceScreen', async () => {
    const user = userEvent.setup();
    const records: EvidenceRecord[] = [
      {
        id: 'ev-avail',
        incidentId: 'inc-1',
        sourceType: 'media',
        sourceId: 'media-avail',
        claimedAt: '2027-01-01T10:00:00Z',
        importedAt: '2027-01-01T10:01:00Z',
        recordHash: null,
        previousHash: null,
        mediaHashes: { 'avail.jpg': 'a'.repeat(64) },
        verificationState: null,
        timestampReceiptState: null,
        isSimulated: false,
        provenanceLevel: 'IMPORTED_EXPORT',
      },
      {
        id: 'ev-fp-only',
        incidentId: 'inc-1',
        sourceType: 'media',
        sourceId: 'media-fp-only',
        claimedAt: '2027-01-01T10:02:00Z',
        importedAt: '2027-01-01T10:03:00Z',
        recordHash: null,
        previousHash: null,
        mediaHashes: { 'fp.jpg': 'b'.repeat(64) },
        verificationState: null,
        timestampReceiptState: null,
        isSimulated: false,
        provenanceLevel: 'IMPORTED_EXPORT',
      },
      {
        id: 'ev-bad',
        incidentId: 'inc-1',
        sourceType: 'media',
        sourceId: 'media-bad',
        claimedAt: '2027-01-01T10:04:00Z',
        importedAt: '2027-01-01T10:05:00Z',
        recordHash: null,
        previousHash: null,
        mediaHashes: { 'bad.jpg': 'c'.repeat(64) },
        verificationState: null,
        timestampReceiptState: null,
        isSimulated: false,
        provenanceLevel: 'IMPORTED_EXPORT',
      },
    ];

    render(
      <EvidenceScreen
        records={records}
        accounts={DEMO_ACCOUNTS}
        messages={DEMO_MESSAGES}
        media={[]}
        vault={{
          initialized: true,
          unlocked: true,
          busy: false,
          statusMessage: null,
          errorMessage: null,
          signerFingerprint: 'fp-123',
          sealedEntries: [],
          verification: null,
          receiptStatus: null,
          receiptServerTime: null,
          receiptError: null,
          availableEncryptedMediaIds: new Set(['media-avail', 'media-bad']),
          storedMediaPreviews: {
            'media-bad': {
              status: 'error',
              integrityFailed: true,
              error: 'Decrypted bytes do not match SHA-256 fingerprint.',
            },
          },
          onOpenStoredMedia: vi.fn().mockResolvedValue(undefined),
          onCoverStoredMedia: vi.fn(),
          onSetupVault: vi.fn().mockResolvedValue(undefined),
          onUnlockVault: vi.fn().mockResolvedValue(undefined),
          onLockVault: vi.fn(),
          onResetVault: vi.fn().mockResolvedValue(undefined),
          onSealChain: vi.fn().mockResolvedValue(undefined),
          onRetryTimestamp: vi.fn().mockResolvedValue(undefined),
          onExportEncryptedPack: vi.fn().mockResolvedValue(undefined),
          onAttachRealMediaFile: vi.fn().mockResolvedValue(undefined),
          onOpenVerifier: vi.fn(),
        }}
      />
    );

    await user.click(screen.getAllByRole('button', { name: 'ev-avail' })[0]!);
    expect(screen.getByText('Encrypted image available locally')).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: 'ev-fp-only' })[0]!);
    expect(
      screen.getByText('Fingerprint only / original image unavailable')
    ).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: 'ev-bad' })[0]!);
    expect(screen.getByText('Image integrity verification failed')).toBeInTheDocument();
  });

  it('reopens offline after simulated refresh, deduplicates rapid imports, and clears preview state on lock, Quick hide, and auto-lock', async () => {
    const user = userEvent.setup();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('/telegram/status')) {
          return new Response(
            JSON.stringify({
              configured: true,
              botUsername: 'vyra_test_bot',
              joinLink: 'https://t.me/vyra_test_bot?start=join-enc',
              allowedChatCount: 1,
              staticAllowlistCount: 0,
              joinedChatCount: 1,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/telegram/messages')) {
          return new Response(
            JSON.stringify({
              messages: [
                {
                  updateId: 1,
                  messageId: 21,
                  chatId: 5001,
                  senderName: 'Sender Enc',
                  senderHandle: '@sender_enc',
                  claimedAt: '2027-01-01T12:00:00Z',
                  text: 'Photo attached',
                  sourceLabel: 'Live (test bot)',
                  attachment: {
                    mediaId: 'media-tg-5001-21',
                    fileName: 'telegram_photo_21.jpg',
                    mimeType: 'image/jpeg',
                    sizeBytes: SAMPLE_JPEG.byteLength,
                    width: 640,
                    height: 480,
                    status: 'available',
                  },
                },
              ],
              latestUpdateId: 1,
              botUsername: 'vyra_test_bot',
              joinLink: 'https://t.me/vyra_test_bot?start=join-enc',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/telegram/media/media-tg-5001-21')) {
          return new Response(SAMPLE_JPEG, {
            status: 200,
            headers: { 'Content-Type': 'image/jpeg' },
          });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });

    let fakeNow = Date.now();
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);

    try {
      const firstMount = render(<App requireAuthOverride />);
      await user.click(screen.getByRole('button', { name: 'Enter VYRA ↗' }));

      const nav = screen.getByRole('navigation', { name: 'Primary' });
      await user.click(within(nav).getByRole('button', { name: /Evidence/i }));
      await user.type(
        await screen.findByLabelText('Vault passphrase', {}, { timeout: 5000 }),
        VAULT_PASS
      );
      await user.click(screen.getByRole('button', { name: 'Set passphrase' }));
      await waitFor(() => {
        expect(
          screen.getByText('Encrypted evidence vault unlocked')
        ).toBeInTheDocument();
      });

      await user.click(within(nav).getByRole('button', { name: /Inbox/i }));
      await user.click(
        screen.getByRole('button', { name: 'Live Telegram (test bot)' })
      );
      const panel = screen.getByLabelText('Live Telegram test-bot relay');
      await user.type(within(panel).getByLabelText('Local relay token'), 'tok-enc');
      await user.click(within(panel).getByRole('button', { name: 'Connect' }));
      await user.click(await screen.findByRole('button', { name: /Sender Enc/i }));

      const card = screen.getByRole('region', {
        name: 'Live image attachment telegram_photo_21.jpg',
      });
      const importBtn = within(card).getByRole('button', {
        name: 'Import image to active case',
      });

      // Duplicate rapid clicks must create only ONE chain record.
      await Promise.all([user.click(importBtn), user.click(importBtn)]);
      await waitFor(() => {
        expect(
          within(card).getByRole('button', { name: 'Image encrypted and saved' })
        ).toBeDisabled();
      });
      expect(card).toHaveTextContent(/Image encrypted and saved to active case\./i);

      const unlockedAfterImport = await unlockVault(VAULT_PASS);
      const entries = await loadEncryptedChainEntries(unlockedAfterImport.key);
      expect(entries).toHaveLength(1);
      expect(entries[0]!.entryType).toBe('attach_media');

      // Quick hide clears vault/previews cleanly.
      await user.click(screen.getByRole('button', { name: 'Quick hide' }));
      await user.click(screen.getByRole('button', { name: 'Return' }));
      expect(screen.queryByText(/Encrypted image available locally/i)).not.toBeInTheDocument();

      // Simulate full page refresh + OFFLINE reopening (relay fetch disabled).
      firstMount.unmount();
      fetchSpy.mockReset();
      fetchSpy.mockRejectedValue(new TypeError('Offline'));

      render(<App requireAuthOverride />);
      await user.click(screen.getByRole('button', { name: 'Enter VYRA ↗' }));
      const nav2 = screen.getByRole('navigation', { name: 'Primary' });
      await user.click(within(nav2).getByRole('button', { name: /Evidence/i }));
      await user.type(
        await screen.findByLabelText('Vault passphrase', {}, { timeout: 5000 }),
        VAULT_PASS
      );
      await user.click(screen.getByRole('button', { name: 'Unlock vault' }));
      await waitFor(() => {
        expect(
          screen.getByText('Encrypted evidence vault unlocked')
        ).toBeInTheDocument();
      });

      // Open rec-0001 offline: encrypted blob is detected locally with zero network calls.
      const recBtns = await screen.findAllByRole('button', { name: 'rec-0001' });
      await user.click(recBtns[0]!);
      expect(
        await screen.findByText('Encrypted image available locally')
      ).toBeInTheDocument();
      expect(fetchSpy).not.toHaveBeenCalled();

      // Lock vault clears availability indicator immediately.
      await user.click(screen.getByRole('button', { name: 'Lock vault' }));
      await waitFor(() => {
        expect(
          screen.queryByText('Encrypted image available locally')
        ).not.toBeInTheDocument();
      });

      // Unlock again, then trigger auto-lock after 4 minutes -> clears again.
      await user.type(screen.getByLabelText('Vault passphrase'), VAULT_PASS);
      await user.click(screen.getByRole('button', { name: 'Unlock vault' }));
      await waitFor(() => {
        expect(
          screen.getByText('Encrypted evidence vault unlocked')
        ).toBeInTheDocument();
      });
      await waitFor(() => {
        expect(screen.getByText(/Vault unlocked\./i)).toBeInTheDocument();
      });
      fakeNow += 240_000;
      document.dispatchEvent(new Event('visibilitychange'));
      expect(
        await screen.findByText(/Locked after inactivity/i)
      ).toBeInTheDocument();
      expect(
        screen.queryByText('Encrypted image available locally')
      ).not.toBeInTheDocument();
    } finally {
      nowSpy.mockRestore();
      fetchSpy.mockRestore();
    }
  }, 25_000);

  it('shows fingerprint-only state for legacy records, rejects mismatched SHA-256, and safely upgrades matching image without duplicating the chain entry', async () => {
    const user = userEvent.setup();
    const sha256 = await hashBytes(SAMPLE_JPEG);
    const mediaId = 'media-tg-1481527133-21';
    const caseA = DEMO_INCIDENTS[0]!.id;
    const originalImportedAt = '2027-01-01T14:00:00Z';

    // Seed a legacy fingerprint-only rec-0001 with NO row in db.mediaBlobs.
    const { key, signingKeyPair } = await initializeVault(VAULT_PASS);
    const legacyEntry = await appendChainEntry([], {
      id: 'rec-0001',
      entryType: 'attach_media',
      targetId: mediaId,
      claimedAt: null,
      importedAt: originalImportedAt,
      payload: {
        incidentId: caseA,
        fileName: 'telegram_photo_21.jpg',
        sizeBytes: SAMPLE_JPEG.byteLength,
        mimeType: 'image/jpeg',
        provenanceLevel: 'IMPORTED_EXPORT',
      },
      mediaHashes: { 'telegram_photo_21.jpg': sha256 },
    });
    const otherCase = {
      ...DEMO_INCIDENTS[0]!,
      id: 'case-other-untouched',
      title: 'Other Untouched Case',
      messageIds: [],
      mediaIds: [],
      accountIds: [],
      userNote: '',
      isSimulated: false,
    };
    await commitCaseWriteTransaction(
      key,
      signingKeyPair,
      buildPersistedCaseState(
        [DEMO_INCIDENTS[0]!, otherCase],
        caseA,
        {
          [mediaId]: {
            fileName: 'telegram_photo_21.jpg',
            sizeBytes: SAMPLE_JPEG.byteLength,
            sha256,
            attachedAt: originalImportedAt,
            incidentId: caseA,
            provenanceLevel: 'IMPORTED_EXPORT',
          },
        },
        {},
        {}
      ),
      [legacyEntry],
      1,
      legacyEntry.recordHash
    );
    expect(await getRawEncryptedMediaBlob(mediaId)).toBeNull();

    // First download returns DIFFERENT bytes (mismatch); second download returns matching SAMPLE_JPEG.
    const wrongJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x42, 0x41, 0x44]);
    let mediaCallCount = 0;
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('/telegram/status')) {
          return new Response(
            JSON.stringify({
              configured: true,
              botUsername: 'vyra_test_bot',
              joinLink: 'https://t.me/vyra_test_bot?start=join-up',
              allowedChatCount: 1,
              staticAllowlistCount: 0,
              joinedChatCount: 1,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/telegram/messages')) {
          return new Response(
            JSON.stringify({
              messages: [
                {
                  updateId: 1,
                  messageId: 21,
                  chatId: 1481527133,
                  senderName: 'Sender Legacy',
                  senderHandle: '@legacy_tg',
                  claimedAt: '2027-01-01T13:59:00Z',
                  text: 'Legacy photo',
                  sourceLabel: 'Live (test bot)',
                  attachment: {
                    mediaId,
                    fileName: 'telegram_photo_21.jpg',
                    mimeType: 'image/jpeg',
                    sizeBytes: SAMPLE_JPEG.byteLength,
                    width: 640,
                    height: 480,
                    status: 'available',
                  },
                },
              ],
              latestUpdateId: 1,
              botUsername: 'vyra_test_bot',
              joinLink: 'https://t.me/vyra_test_bot?start=join-up',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes(`/telegram/media/${mediaId}`)) {
          mediaCallCount += 1;
          return new Response(mediaCallCount === 1 ? wrongJpeg : SAMPLE_JPEG, {
            status: 200,
            headers: { 'Content-Type': 'image/jpeg' },
          });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });

    try {
      render(<App requireAuthOverride />);
      await user.click(screen.getByRole('button', { name: 'Enter VYRA ↗' }));

      // Unlock vault
      const nav = screen.getByRole('navigation', { name: 'Primary' });
      await user.click(within(nav).getByRole('button', { name: /Evidence/i }));
      await user.type(
        await screen.findByLabelText('Vault passphrase', {}, { timeout: 5000 }),
        VAULT_PASS
      );
      await user.click(screen.getByRole('button', { name: 'Unlock vault' }));
      await waitFor(() => {
        expect(
          screen.getByText('Encrypted evidence vault unlocked')
        ).toBeInTheDocument();
      });

      // Evidence initially shows Fingerprint only / original image unavailable
      await user.click(
        (await screen.findAllByRole('button', { name: 'rec-0001' }))[0]!
      );
      expect(
        screen.getByText('Fingerprint only / original image unavailable')
      ).toBeInTheDocument();

      // Open Inbox and connect relay -> MUST NOT claim "Image encrypted and saved"
      await user.click(within(nav).getByRole('button', { name: /Inbox/i }));
      await user.click(
        screen.getByRole('button', { name: 'Live Telegram (test bot)' })
      );
      const panel = screen.getByLabelText('Live Telegram test-bot relay');
      await user.type(within(panel).getByLabelText('Local relay token'), 'tok-up');
      await user.click(within(panel).getByRole('button', { name: 'Connect' }));
      await user.click(
        await screen.findByRole('button', { name: /Sender Legacy/i })
      );

      const card = screen.getByRole('region', {
        name: 'Live image attachment telegram_photo_21.jpg',
      });
      expect(card).toHaveTextContent(
        'Fingerprint saved — no encrypted copy yet'
      );
      expect(card).not.toHaveTextContent('Image encrypted and saved');
      const saveBtn = within(card).getByRole('button', {
        name: 'Save encrypted copy',
      });
      expect(saveBtn).toBeEnabled();

      // Attempt 1: mismatched SHA-256 -> REJECTED, original record preserved, no blob saved
      await user.click(saveBtn);
      expect(await within(card).findByRole('alert')).toHaveTextContent(
        /does not match the saved SHA-256 fingerprint/i
      );
      expect(await getRawEncryptedMediaBlob(mediaId)).toBeNull();
      expect(
        within(card).getByRole('button', { name: 'Save encrypted copy' })
      ).toBeEnabled();

      // Attempt 2: matching SHA-256 -> SUCCEEDS without adding duplicate chain entry
      await user.click(
        within(card).getByRole('button', { name: 'Save encrypted copy' })
      );
      await waitFor(() => {
        expect(
          within(card).getByRole('button', { name: 'Image encrypted and saved' })
        ).toBeDisabled();
      });
      expect(card).toHaveTextContent('Image encrypted and saved to active case.');

      // Verify DB state: blob saved, original metadata preserved, ONLY 1 chain entry (rec-0001)
      const savedBlob = await getRawEncryptedMediaBlob(mediaId);
      expect(savedBlob).not.toBeNull();
      expect(savedBlob!.incidentId).toBe(caseA);
      expect(savedBlob!.sha256).toBe(sha256);
      expect(savedBlob!.importedAt).toBe(originalImportedAt);
      expect(savedBlob!.provenanceLevel).toBe('IMPORTED_EXPORT');

      const chain = await loadEncryptedChainEntries(key);
      expect(chain).toHaveLength(1);
      expect(chain[0]!.id).toBe('rec-0001');
      expect(chain[0]!.importedAt).toBe(originalImportedAt);
      expect(chain[0]!.mediaHashes['telegram_photo_21.jpg']).toBe(sha256);
      expect((await verifyEvidenceChain(chain)).valid).toBe(true);

      // Case isolation: other case remains unaffected
      expect(
        (await listEncryptedMediaBlobIdsForCase('case-other-untouched')).size
      ).toBe(0);

      // Evidence screen now shows "Encrypted image available locally"
      await user.click(within(nav).getByRole('button', { name: /Evidence/i }));
      await user.click(
        (await screen.findAllByRole('button', { name: 'rec-0001' }))[0]!
      );
      expect(
        await screen.findByText('Encrypted image available locally')
      ).toBeInTheDocument();
    } finally {
      fetchSpy.mockRestore();
    }
  }, 25_000);
});
