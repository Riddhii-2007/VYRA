import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type {
  ChainVerificationResult,
  SealedEvidenceEntry,
} from '../crypto/chain-types';
import { analyzeMessagesWithRules } from '../detection/rules';
import type { StoredManipulationCheck } from '../media/imageForensics';
import type { Account, Incident, MediaItem, Message } from '../types/domain';
import {
  HELD_MEDIA_PLACEHOLDER,
  HELD_MESSAGE_PLACEHOLDER,
  INITIAL_COMPLAINT_OPTIONS,
  type ComplaintOptions,
} from '../utils/complaintPack';
import { ComplaintScreen, type ComplaintDraftState } from './ComplaintScreen';

function buildFixture() {
  const accounts: Account[] = [
    {
      id: 'acc-real-1',
      handle: '@sender_real',
      displayName: 'Sender Real',
      platform: 'Imported chat',
      contextNote: 'Imported',
      createdAt: '2027-01-01T10:00:00Z',
      isSimulated: false,
      sourceLabel: 'Imported chat',
      provenanceLevel: 'IMPORTED_EXPORT',
    },
    {
      id: 'acc-sim-2',
      handle: '@sim_two',
      displayName: 'Sim Two',
      platform: 'Simulated messenger',
      contextNote: 'Simulated',
      createdAt: '2027-01-01T11:00:00Z',
      isSimulated: true,
    },
  ];

  const messages: Message[] = [
    {
      id: 'm-held',
      accountId: 'acc-real-1',
      threadId: 'thr-imp-1',
      direction: 'incoming',
      text: 'I will leak your private photo. Phone 9876543210.',
      language: 'en',
      claimedAt: '2027-01-01T10:00:00Z',
      importedAt: '2027-01-01T10:05:00Z',
      mediaIds: ['med-held'],
      replyToId: null,
      analysisStatus: 'not_analysed',
      triageAction: null,
      isSimulated: false,
      sourceLabel: 'Imported chat',
      provenanceLevel: 'IMPORTED_EXPORT',
    },
    {
      id: 'm-normal',
      accountId: 'acc-sim-2',
      threadId: 'thr-sim-2',
      direction: 'incoming',
      text: 'Please send me your home address today.',
      language: 'en',
      claimedAt: '2027-01-01T11:00:00Z',
      importedAt: '2027-01-01T11:05:00Z',
      mediaIds: ['med-open'],
      replyToId: null,
      analysisStatus: 'not_analysed',
      triageAction: null,
      isSimulated: true,
    },
  ];

  const media: MediaItem[] = [
    {
      id: 'med-held',
      fileName: 'secret-held-photo.png',
      mimeType: 'image/png',
      sizeBytes: 1200,
      width: 200,
      height: 150,
      placeholderLabel: 'Uploaded image',
      description: '',
      createdAt: '2027-01-01T10:00:00Z',
      sha256: 'a'.repeat(64),
      perceptualHash: '0123456789abcdef',
      manipulationResult: null,
      isSimulated: false,
    },
    {
      id: 'med-open',
      fileName: 'normal-screenshot.png',
      mimeType: 'image/png',
      sizeBytes: 900,
      width: 100,
      height: 100,
      placeholderLabel: 'Simulated placeholder',
      description: '',
      createdAt: '2027-01-01T11:00:00Z',
      sha256: null,
      perceptualHash: null,
      manipulationResult: null,
      isSimulated: true,
    },
  ];

  const incident: Incident = {
    id: 'case-pf-1',
    title: 'Mixed complaint test case',
    summary: 'Test summary',
    status: 'open',
    accountIds: ['acc-real-1', 'acc-sim-2'],
    messageIds: ['m-held', 'm-normal'],
    mediaIds: ['med-held', 'med-open'],
    openedAt: '2027-01-01T10:00:00Z',
    updatedAt: '2027-01-01T11:05:00Z',
    userNote: '',
    isSimulated: false,
  };

  const sealedEntries: SealedEvidenceEntry[] = [
    {
      id: 'rec-0001',
      sequenceIndex: 0,
      entryType: 'add_message',
      targetId: 'm-held',
      claimedAt: '2027-01-01T10:00:00Z',
      importedAt: '2027-01-01T10:05:00Z',
      payload: { incidentId: 'case-pf-1', provenanceLevel: 'IMPORTED_EXPORT' },
      mediaHashes: {},
      previousHash: null,
      recordHash: '1'.repeat(64),
    },
    {
      id: 'rec-0002',
      sequenceIndex: 1,
      entryType: 'attach_media',
      targetId: 'med-held',
      claimedAt: '2027-01-01T10:00:00Z',
      importedAt: '2027-01-01T10:05:00Z',
      payload: { incidentId: 'case-pf-1', provenanceLevel: 'USER_SUBMITTED' },
      mediaHashes: { 'secret-held-photo.png': 'a'.repeat(64) },
      previousHash: '1'.repeat(64),
      recordHash: '2'.repeat(64),
    },
  ];

  const verification: ChainVerificationResult = {
    valid: true,
    firstBrokenRecordId: null,
    firstBrokenIndex: null,
    reason: null,
    recordCount: 2,
    latestHash: '2'.repeat(64),
  };

  const manipulationChecks: Record<string, StoredManipulationCheck | null> = {
    'med-held': {
      verdict: 'potential_manipulation',
      summary: 'Block variance anomaly detected (heuristic only).',
      signals: ['metadata_editor_marker'],
      method: 'metadata_and_pixel_heuristics',
      pixelStats: {
        blockSize: 8,
        blockCount: 64,
        medianEnergy: 1.2,
        p95Energy: 7.4,
        varianceRatio: 6.2,
        outlierFraction: 0.12,
      },
      checkedAt: '2027-01-01T10:05:00Z',
      limitations: 'Heuristic only, not proof.',
    },
  };

  const detectionResults = new Map(
    analyzeMessagesWithRules(messages).map((r) => [r.messageId, r])
  );

  return {
    accounts,
    messages,
    media,
    incident,
    sealedEntries,
    verification,
    manipulationChecks,
    detectionResults,
  };
}

function Harness(props: {
  resetEpoch?: number;
  emptyCase?: boolean;
}) {
  const f = buildFixture();
  const [options, setOptions] = useState<ComplaintOptions>(
    INITIAL_COMPLAINT_OPTIONS
  );
  const [draftState, setDraftState] = useState<ComplaintDraftState>({
    platformDraft: null,
    cybercrimeDraft: null,
  });

  const incident = props.emptyCase
    ? { ...f.incident, id: 'case-empty', messageIds: [], mediaIds: [], accountIds: [] }
    : f.incident;

  return (
    <ComplaintScreen
      incident={incident}
      accounts={f.accounts}
      messages={f.messages}
      media={props.emptyCase ? [] : f.media}
      detectionResults={f.detectionResults}
      options={options}
      onOptionsChange={setOptions}
      draftState={draftState}
      onDraftStateChange={setDraftState}
      onBackToCase={vi.fn()}
      sealedEntries={props.emptyCase ? [] : f.sealedEntries}
      verification={props.emptyCase ? null : f.verification}
      receiptStatus="not_timestamped"
      signerFingerprint="fp-pf-test-1234"
      manipulationChecks={f.manipulationChecks}
      resetEpoch={props.resetEpoch ?? 0}
      onOpenEvidence={vi.fn()}
    />
  );
}

describe('ComplaintScreen (P-F)', () => {
  it('enforces Protected View, evidence selection, victim details, explicit approval, and accurate .txt/.json exports', async () => {
    const user = userEvent.setup();
    const capturedBlobs: Blob[] = [];
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = (obj: Blob | MediaSource) => {
      if (obj instanceof Blob) capturedBlobs.push(obj);
      return 'blob:pf-test';
    };
    URL.revokeObjectURL = () => {};

    try {
      const { container, rerender } = render(<Harness resetEpoch={0} />);

      // Honest mixed provenance badge & official reporting guidance
      expect(screen.getByText('Mixed (Simulated + real)')).toBeInTheDocument();
      const whatNow = screen.getByLabelText('What now?');
      expect(whatNow.textContent).toContain('1930');
      expect(whatNow.textContent).toContain('112');
      expect(whatNow.textContent).toContain('cybercrime.gov.in');
      expect(whatNow.textContent).toMatch(/does not offer a public API for third-party apps/i);
      // Legal rule stays collapsed by default so it never applies to unrelated messages
      expect(screen.queryByText(/two hours/i)).not.toBeInTheDocument();
      await user.click(
        screen.getByRole('button', {
          name: /View takedown rule \(intimate or morphed images only\)/i,
        })
      );
      expect(whatNow.textContent).toMatch(/Rule 3\(2\)\(b\)/i);
      expect(whatNow.textContent).toMatch(/two hours/i);

      // Held message content and held media filename must NEVER leak by default
      expect(container.innerHTML).not.toContain('secret-held-photo.png');
      expect(container.innerHTML).not.toContain('I will leak your private photo');
      expect(container.innerHTML).not.toContain('9876543210');
      expect(container.textContent).toContain(HELD_MESSAGE_PLACEHOLDER);
      expect(container.textContent).toContain(HELD_MEDIA_PLACEHOLDER);

      // Evidence index displays real provenance, chain status, and non-proof heuristic finding
      const indexSection = screen.getByLabelText('Evidence index and integrity');
      expect(indexSection.textContent).toContain('IMPORTED_EXPORT');
      expect(indexSection.textContent).toContain('USER_SUBMITTED');
      expect(indexSection.textContent).toContain('SIMULATED_CAPTURE');
      expect(indexSection.textContent).toContain('on-device heuristic, not proof');

      // Download buttons remain disabled until explicit user approval
      const downloadTxt = screen.getByRole('button', {
        name: /Download complaint document \(\.txt\)/i,
      });
      const downloadJson = screen.getByRole('button', {
        name: /Download evidence index \(\.json\)/i,
      });
      expect(downloadTxt).toBeDisabled();
      expect(downloadJson).toBeDisabled();

      // Add victim details & uncheck the simulated message so it is excluded
      await user.type(screen.getByLabelText('Name or alias'), 'Meera K');
      await user.type(
        screen.getByLabelText('Your incident summary note'),
        'Started on 1 Jan.'
      );
      const selectionSection = screen.getByLabelText('Select evidence to include');
      const simCheckbox = within(selectionSection).getByLabelText(/@sim_two/i);
      await user.click(simCheckbox);
      expect(within(selectionSection).getByText('1/2 messages · 2/2 media')).toBeInTheDocument();

      // Explicitly approve and export both .txt and .json
      await user.click(
        screen.getByLabelText(/I have reviewed the selected evidence/i)
      );
      expect(downloadTxt).toBeEnabled();
      expect(downloadJson).toBeEnabled();

      await user.click(downloadTxt);
      await user.click(downloadJson);
      expect(capturedBlobs).toHaveLength(2);

      const exportedTxt = await capturedBlobs[0]!.text();
      expect(exportedTxt).toContain('Submission status: NOT SUBMITTED');
      expect(exportedTxt).toContain('Meera K');
      expect(exportedTxt).toContain('Started on 1 Jan.');
      expect(exportedTxt).toContain(HELD_MESSAGE_PLACEHOLDER);
      expect(exportedTxt).toContain(HELD_MEDIA_PLACEHOLDER);
      expect(exportedTxt).not.toContain('secret-held-photo.png');
      expect(exportedTxt).not.toContain('9876543210');
      expect(exportedTxt).not.toContain('Please send me your home address today.');

      const exportedJson = JSON.parse(await capturedBlobs[1]!.text());
      expect(exportedJson.format).toBe('vyra-complaint-evidence-index-v1');
      expect(exportedJson.submissionStatus).toBe('NOT_SUBMITTED');
      expect(exportedJson.integritySummary.vaultStatus).toBe('verified');
      expect(exportedJson.integritySummary.signerFingerprint).toBe('fp-pf-test-1234');
      expect(exportedJson.evidenceIndex.some((e: { sourceId: string }) => e.sourceId === 'm-normal')).toBe(false);

      // Quick hide / auto-lock resetEpoch clears victim details and resets approval
      rerender(<Harness resetEpoch={1} />);
      expect(screen.getByLabelText('Name or alias')).toHaveValue('');
      expect(downloadTxt).toBeDisabled();
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('handles empty cases honestly with clear missing-information notes and zero fabricated details', () => {
    render(<Harness emptyCase />);
    const missing = screen.getByLabelText('Missing information and limitations');
    expect(missing.textContent).toMatch(/No saved messages are currently selected/i);
    expect(missing.textContent).toMatch(/Evidence Vault has no sealed hash-chain entries/i);
    expect(missing.textContent).toMatch(/No valid server timestamp receipt/i);
    expect(missing.textContent).toMatch(/Your name \/ alias has not been added/i);
  });
});
