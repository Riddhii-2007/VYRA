import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { analyzeMessagesWithRules } from '../detection/rules';
import { EvidenceScreen } from '../screens/EvidenceScreen';
import type { Account, EvidenceRecord, MediaItem, Message } from '../types/domain';
import { buildManipulationAssessment } from './imageForensics';

describe('EvidenceScreen manipulation analysis & reuse separation (P-C)', () => {
  it('renders manipulation findings separately from reuse labels and preserves Protected View masking', async () => {
    const user = userEvent.setup();
    const secretFile = 'victim-held-deepfake-check-777.png';
    const openFile = 'public-duplicate-101.png';

    const accounts: Account[] = [
      {
        id: 'acc-pc-1',
        handle: '@pc_sender',
        displayName: 'Sender PC',
        platform: 'Live (test bot)',
        contextNote: '',
        createdAt: '2027-01-02T17:00:00Z',
        isSimulated: false,
        sourceLabel: 'Live (test bot)',
        provenanceLevel: 'IMPORTED_EXPORT',
      },
    ];
    const messages: Message[] = [
      {
        id: 'pc-msg-held',
        accountId: 'acc-pc-1',
        threadId: 'thr-tg-pc',
        direction: 'incoming',
        text: 'I will leak your private photo now.',
        language: 'en',
        claimedAt: '2027-01-02T17:00:00Z',
        importedAt: '2027-01-02T17:00:02Z',
        mediaIds: ['med-pc-1'],
        replyToId: null,
        analysisStatus: 'not_analysed',
        triageAction: null,
        isSimulated: false,
        sourceLabel: 'Live (test bot)',
        provenanceLevel: 'IMPORTED_EXPORT',
      },
    ];
    const media: MediaItem[] = [
      {
        id: 'med-pc-1',
        fileName: secretFile,
        mimeType: 'image/png',
        sizeBytes: 2048,
        width: 128,
        height: 128,
        placeholderLabel: 'PC image',
        description: '',
        createdAt: '2027-01-02T17:00:00Z',
        sha256: 'a'.repeat(64),
        perceptualHash: '0123456789abcdef',
        manipulationResult: null,
        isSimulated: false,
      },
    ];
    const records: EvidenceRecord[] = [
      {
        id: 'med-pc-1',
        incidentId: 'case-pc',
        sourceType: 'media',
        sourceId: 'med-pc-1',
        claimedAt: '2027-01-02T17:00:00Z',
        importedAt: '2027-01-02T17:00:02Z',
        recordHash: null,
        previousHash: null,
        mediaHashes: { [secretFile]: 'a'.repeat(64) },
        verificationState: null,
        timestampReceiptState: null,
        isSimulated: false,
        provenanceLevel: 'IMPORTED_EXPORT',
      },
    ];

    const check = buildManipulationAssessment({
      metadataSignals: ['metadata_ai_generator_marker'],
      pixelResult: {
        pixelStats: {
          blockSize: 16,
          blockCount: 64,
          medianEnergy: 10,
          p95Energy: 180,
          varianceRatio: 18,
          outlierFraction: 0.06,
        },
        pixelAnomaly: true,
        resolutionTooSmall: false,
      },
    });

    const det = new Map(
      analyzeMessagesWithRules(messages).map((r) => [r.messageId, r])
    );
    const noopAsync = async () => {};

    render(
      <EvidenceScreen
        records={records}
        accounts={accounts}
        messages={messages}
        media={media}
        detectionResults={det}
        releasedMessageIds={new Set()}
        activeIncidentId="case-pc"
        vault={{
          initialized: true,
          unlocked: true,
          busy: false,
          statusMessage: null,
          errorMessage: null,
          signerFingerprint: 'fp-pc',
          sealedEntries: [],
          verification: null,
          receiptStatus: 'not_timestamped',
          receiptServerTime: null,
          receiptError: null,
          perceptualHashes: {
            'med-pc-1': { hash: '0123456789abcdef', error: null },
          },
          imageReuseMatches: {
            'med-pc-1': [
              {
                otherMediaId: 'med-pc-2',
                otherFileName: openFile,
                otherIncidentId: 'case-pc',
                otherIncidentTitle: 'PC case',
                otherProvenanceLevel: 'USER_SUBMITTED',
                matchKind: 'exact_bytes',
                matchLabel: 'Exact file reuse (identical bytes)',
                detail: `Identical SHA-256 bytes (${openFile}).`,
                hammingDistance: 0,
                isHiddenInProtectedView: false,
                sameCase: true,
              },
            ],
          },
          manipulationChecks: {
            'med-pc-1': check,
          },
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

    await user.click(screen.getAllByRole('button', { name: 'med-pc-1' })[0]!);
    const drawer = screen.getByLabelText('Details for med-pc-1');

    // Held filename never leaks anywhere inside EvidenceScreen drawer
    expect(drawer.innerHTML).not.toContain(secretFile);

    // Reuse section uses clear P-C label separately from manipulation section
    const reuseRegion = within(drawer).getByRole('region', {
      name: 'Possible image reuse matches',
    });
    expect(within(reuseRegion).getByText('Exact duplicate')).toBeInTheDocument();
    expect(within(reuseRegion).getByText(new RegExp(openFile))).toBeInTheDocument();

    // Manipulation analysis section displays honest heuristic verdict & limitations
    const manipRegion = within(drawer).getByRole('region', {
      name: 'Manipulation analysis findings',
    });
    expect(
      within(manipRegion).getByText('Potential manipulation')
    ).toBeInTheDocument();
    expect(
      within(manipRegion).getByText(/cannot confirm splicing/i)
    ).toBeInTheDocument();
    expect(
      within(manipRegion).getAllByText(/AI image-generation tool/i).length
    ).toBeGreaterThanOrEqual(1);
  });
});
