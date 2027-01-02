import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { analyzeMessagesWithRules } from '../detection/rules';
import { EvidenceScreen } from '../screens/EvidenceScreen';
import type {
  Account,
  EvidenceRecord,
  MediaItem,
  Message,
} from '../types/domain';
import type { SealedEvidenceEntry } from '../crypto/chain-types';

const HELD_ONLY_FILE = 'secret-ev-held-901.png';
const MIXED_FILE = 'secret-ev-mixed-402.jpg';
const OPEN_FILE = 'normal-ev-notes-303.png';
const SEALED_HASH_A = 'a'.repeat(64);
const SEALED_HASH_B = 'b'.repeat(64);

function buildFixture() {
  const accounts: Account[] = [
    {
      id: 'acc-ev-a',
      handle: '@ev_sender_a',
      displayName: 'Sender A',
      platform: 'Live (test bot)',
      contextNote: '',
      createdAt: '2027-01-02T10:00:00Z',
      isSimulated: false,
      sourceLabel: 'Live (test bot)',
      provenanceLevel: 'IMPORTED_EXPORT',
    },
    {
      id: 'acc-ev-b',
      handle: '@ev_sender_b',
      displayName: 'Sender B',
      platform: 'Live (test bot)',
      contextNote: '',
      createdAt: '2027-01-02T10:05:00Z',
      isSimulated: false,
      sourceLabel: 'Live (test bot)',
      provenanceLevel: 'IMPORTED_EXPORT',
    },
  ];

  const media: MediaItem[] = [
    {
      id: 'med-ev-held',
      fileName: HELD_ONLY_FILE,
      mimeType: 'image/png',
      sizeBytes: 1200,
      width: 200,
      height: 150,
      placeholderLabel: 'Held placeholder',
      description: '',
      createdAt: '2027-01-02T10:00:00Z',
      sha256: null,
      perceptualHash: null,
      manipulationResult: null,
      isSimulated: true,
    },
    {
      id: 'med-ev-mixed',
      fileName: MIXED_FILE,
      mimeType: 'image/jpeg',
      sizeBytes: 1400,
      width: 200,
      height: 150,
      placeholderLabel: 'Mixed placeholder',
      description: '',
      createdAt: '2027-01-02T10:01:00Z',
      sha256: null,
      perceptualHash: null,
      manipulationResult: null,
      isSimulated: false,
    },
    {
      id: 'med-ev-open',
      fileName: OPEN_FILE,
      mimeType: 'image/png',
      sizeBytes: 1000,
      width: 200,
      height: 150,
      placeholderLabel: 'Open placeholder',
      description: '',
      createdAt: '2027-01-02T10:05:00Z',
      sha256: null,
      perceptualHash: null,
      manipulationResult: null,
      isSimulated: true,
    },
    {
      id: 'med-ev-blank',
      fileName: '   ',
      mimeType: 'image/png',
      sizeBytes: 800,
      width: 100,
      height: 100,
      placeholderLabel: 'Blank placeholder',
      description: '',
      createdAt: '2027-01-02T10:06:00Z',
      sha256: null,
      perceptualHash: null,
      manipulationResult: null,
      isSimulated: true,
    },
  ];

  const messages: Message[] = [
    {
      id: 'ev-msg-held',
      accountId: 'acc-ev-a',
      threadId: 'thr-tg-ev-a',
      direction: 'incoming',
      text: 'I will leak your private photo now.',
      language: 'en',
      claimedAt: '2027-01-02T10:00:00Z',
      importedAt: '2027-01-02T10:00:05Z',
      mediaIds: ['med-ev-held', 'med-ev-mixed'],
      replyToId: null,
      analysisStatus: 'not_analysed',
      triageAction: null,
      isSimulated: false,
      sourceLabel: 'Live (test bot)',
      provenanceLevel: 'IMPORTED_EXPORT',
    },
    {
      id: 'ev-msg-open',
      accountId: 'acc-ev-b',
      threadId: 'thr-tg-ev-b',
      direction: 'incoming',
      text: 'Here are the notes from class.',
      language: 'en',
      claimedAt: '2027-01-02T10:05:00Z',
      importedAt: '2027-01-02T10:05:05Z',
      mediaIds: ['med-ev-mixed', 'med-ev-open', 'med-ev-blank'],
      replyToId: null,
      analysisStatus: 'not_analysed',
      triageAction: null,
      isSimulated: false,
      sourceLabel: 'Live (test bot)',
      provenanceLevel: 'IMPORTED_EXPORT',
    },
  ];

  const records: EvidenceRecord[] = [
    {
      id: 'ev-med-held',
      incidentId: 'case-ev-1',
      sourceType: 'media',
      sourceId: 'med-ev-held',
      claimedAt: '2027-01-02T10:00:00Z',
      importedAt: '2027-01-02T10:00:05Z',
      recordHash: null,
      previousHash: null,
      mediaHashes: { [HELD_ONLY_FILE]: SEALED_HASH_A },
      verificationState: null,
      timestampReceiptState: null,
      isSimulated: false,
      provenanceLevel: 'IMPORTED_EXPORT',
    },
    {
      id: 'ev-med-mixed',
      incidentId: 'case-ev-1',
      sourceType: 'media',
      sourceId: 'med-ev-mixed',
      claimedAt: '2027-01-02T10:01:00Z',
      importedAt: '2027-01-02T10:01:05Z',
      recordHash: null,
      previousHash: null,
      mediaHashes: { [MIXED_FILE]: SEALED_HASH_B },
      verificationState: null,
      timestampReceiptState: null,
      isSimulated: false,
      provenanceLevel: 'IMPORTED_EXPORT',
    },
    {
      id: 'ev-med-open',
      incidentId: 'case-ev-1',
      sourceType: 'media',
      sourceId: 'med-ev-open',
      claimedAt: '2027-01-02T10:05:00Z',
      importedAt: '2027-01-02T10:05:05Z',
      recordHash: null,
      previousHash: null,
      mediaHashes: { [OPEN_FILE]: null },
      verificationState: null,
      timestampReceiptState: null,
      isSimulated: true,
      provenanceLevel: 'SIMULATED_CAPTURE',
    },
    {
      id: 'ev-med-blank',
      incidentId: 'case-ev-1',
      sourceType: 'media',
      sourceId: 'med-ev-blank',
      claimedAt: '2027-01-02T10:06:00Z',
      importedAt: '2027-01-02T10:06:05Z',
      recordHash: null,
      previousHash: null,
      mediaHashes: { 'med-ev-blank': null },
      verificationState: null,
      timestampReceiptState: null,
      isSimulated: true,
      provenanceLevel: 'SIMULATED_CAPTURE',
    },
  ];

  const sealedEntries: SealedEvidenceEntry[] = [
    {
      id: 'rec-0001',
      sequenceIndex: 0,
      entryType: 'attach_media',
      targetId: 'med-ev-held',
      claimedAt: '2027-01-02T10:00:00Z',
      importedAt: '2027-01-02T10:00:05Z',
      payload: { incidentId: 'case-ev-1', fileName: HELD_ONLY_FILE },
      mediaHashes: { [HELD_ONLY_FILE]: SEALED_HASH_A },
      previousHash: null,
      recordHash: '1'.repeat(64),
    },
  ];

  const detectionResults = new Map(
    analyzeMessagesWithRules(messages).map((r) => [r.messageId, r])
  );

  return { accounts, media, messages, records, sealedEntries, detectionResults };
}

describe('EvidenceScreen Protected View held media filename masking (P-A1.3)', () => {
  it('masks held and mixed media filenames in table, mobile list, and sealed mediaHashes display without mutating sealed data', async () => {
    const user = userEvent.setup();
    const { accounts, media, messages, records, sealedEntries, detectionResults } =
      buildFixture();

    const originalMediaHashes = { ...sealedEntries[0]!.mediaHashes };
    const noopAsync = async () => {};

    const { container, rerender } = render(
      <EvidenceScreen
        records={records}
        accounts={accounts}
        messages={messages}
        media={media}
        detectionResults={detectionResults}
        releasedMessageIds={new Set()}
        activeIncidentId="case-ev-1"
        vault={{
          initialized: true,
          unlocked: true,
          busy: false,
          statusMessage: null,
          errorMessage: null,
          signerFingerprint: 'fp-123',
          sealedEntries,
          verification: {
            valid: true,
            firstBrokenRecordId: null,
            firstBrokenIndex: null,
            reason: null,
            recordCount: 1,
            latestHash: '1'.repeat(64),
          },
          receiptStatus: 'not_timestamped',
          receiptServerTime: null,
          receiptError: null,
          onSetupVault: noopAsync,
          onUnlockVault: noopAsync,
          onLockVault: () => {},
          onResetVault: noopAsync,
          onSealChain: noopAsync,
          onRetryTimestamp: noopAsync,
          onExportEncryptedPack: noopAsync,
          onAttachRealMediaFile: noopAsync,
          onOpenVerifier: () => {},
        }}
      />
    );

    // Verification status still works and displays chain valid
    expect(container.textContent).toContain('Append-only chain valid');

    // Held and mixed-reference filenames never appear anywhere in DOM / attributes
    expect(container.innerHTML).not.toContain(HELD_ONLY_FILE);
    expect(container.innerHTML).not.toContain(MIXED_FILE);
    expect(container.textContent).toContain(OPEN_FILE);
    expect(container.textContent).toContain('Unnamed image');
    expect(
      screen.getAllByText('Held image (Protected View)').length
    ).toBeGreaterThanOrEqual(4); // 2 records x (desktop + mobile)

    // Open the sealed held media record drawer and verify mediaHashes key is masked while SHA-256 remains visible
    const recBtns = screen.getAllByRole('button', { name: 'rec-0001' });
    await user.click(recBtns[0]!);
    const drawer = screen.getByLabelText('Details for rec-0001');
    expect(drawer.innerHTML).not.toContain(HELD_ONLY_FILE);
    expect(drawer.textContent).toContain(`Held image (Protected View): ${SEALED_HASH_A}`);
    expect(within(drawer).getByText('Chain valid · Receipt: Not yet timestamped')).toBeInTheDocument();

    // Also inspect mixed-reference record drawer
    const mixedBtns = screen.getAllByRole('button', { name: 'ev-med-mixed' });
    await user.click(mixedBtns[0]!);
    const mixedDrawer = screen.getByLabelText('Details for ev-med-mixed');
    expect(mixedDrawer.innerHTML).not.toContain(MIXED_FILE);
    expect(mixedDrawer.textContent).toContain(
      `Held image (Protected View): ${SEALED_HASH_B}`
    );

    // Underlying sealed record and mediaHashes keys were NOT mutated
    expect(sealedEntries[0]!.mediaHashes).toEqual(originalMediaHashes);
    expect(records[0]!.mediaHashes).toEqual({ [HELD_ONLY_FILE]: SEALED_HASH_A });

    // Releasing the held message restores normal-view filenames
    rerender(
      <EvidenceScreen
        records={records}
        accounts={accounts}
        messages={messages}
        media={media}
        detectionResults={detectionResults}
        releasedMessageIds={new Set(['ev-msg-held'])}
        activeIncidentId="case-ev-1"
      />
    );
    expect(container.textContent).toContain(HELD_ONLY_FILE);
    expect(container.textContent).toContain(MIXED_FILE);
  });
});
