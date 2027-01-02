import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { EvidenceChainView } from './EvidenceChainView';
import type {
  ChainVerificationResult,
  SealedEvidenceEntry,
} from '../crypto/chain-types';

const SEALED_ENTRIES: SealedEvidenceEntry[] = [
  {
    id: 'rec-0001',
    sequenceIndex: 0,
    entryType: 'add_message',
    targetId: 'msg-held-99',
    claimedAt: '2027-01-01T09:00:00Z',
    importedAt: '2027-01-01T09:05:00Z',
    payload: { incidentId: 'case-1' },
    mediaHashes: {},
    previousHash: null,
    recordHash: 'a'.repeat(64),
  },
  {
    id: 'rec-0002',
    sequenceIndex: 1,
    entryType: 'attach_media',
    targetId: 'media-held-77',
    claimedAt: '2027-01-01T09:10:00Z',
    importedAt: '2027-01-01T09:12:00Z',
    payload: { incidentId: 'case-1', fileName: 'private-leak-photo.png' },
    mediaHashes: { 'private-leak-photo.png': 'b'.repeat(64) },
    previousHash: 'a'.repeat(64),
    recordHash: 'c'.repeat(64),
  },
  {
    id: 'rec-0003',
    sequenceIndex: 2,
    entryType: 'add_message',
    targetId: 'msg-open-03',
    claimedAt: '2027-01-01T09:20:00Z',
    importedAt: '2027-01-01T09:22:00Z',
    payload: { incidentId: 'case-1' },
    mediaHashes: {},
    previousHash: 'c'.repeat(64),
    recordHash: 'd'.repeat(64),
  },
];

const BROKEN_VERIFICATION: ChainVerificationResult = {
  valid: false,
  firstBrokenRecordId: 'rec-0002',
  firstBrokenIndex: 1,
  reason: 'Hash mismatch at rec-0002.',
  recordCount: 3,
  latestHash: 'd'.repeat(64),
};

describe('EvidenceChainView', () => {
  it('renders a clear empty state when no records have been sealed', () => {
    render(
      <EvidenceChainView
        sealedEntries={[]}
        verification={null}
        receiptStatus={null}
        receiptServerTime={null}
        signerFingerprint={null}
      />
    );
    expect(screen.getByText(/No sealed records yet/i)).toBeInTheDocument();
  });

  it('renders the accessible 2D sequential chain with distinct verification states, Protected View masking, and keyboard selection', async () => {
    const user = userEvent.setup();
    const onSelectEntry = vi.fn();

    const { container } = render(
      <EvidenceChainView
        sealedEntries={SEALED_ENTRIES}
        verification={BROKEN_VERIFICATION}
        receiptStatus="not_timestamped"
        receiptServerTime={null}
        signerFingerprint="fp-abcdef1234567890"
        heldMessageIds={new Set(['msg-held-99'])}
        heldMediaIds={new Set(['media-held-77'])}
        onSelectEntry={onSelectEntry}
      />
    );

    // Wait for lazy 3D chunk to attempt mount and fall back to 2D in jsdom (no WebGL)
    const fallbackNote = await screen.findByText(
      /3D view is unavailable on this device or browser/i,
      {},
      { timeout: 4000 }
    );
    expect(fallbackNote).toBeInTheDocument();

    // Header summary states exact broken record ID without colour-only coding
    expect(container.textContent).toContain('Broken at rec-0002');

    // Held targets and filenames must never appear anywhere in the DOM
    expect(container.innerHTML).not.toContain('msg-held-99');
    expect(container.innerHTML).not.toContain('media-held-77');
    expect(container.innerHTML).not.toContain('private-leak-photo.png');
    expect(container.textContent).toContain('Held message (Protected View)');
    expect(container.textContent).toContain('Held image (Protected View)');
    expect(container.textContent).toContain('msg-open-03');

    const list = screen.getByRole('list', {
      name: 'Sequential evidence chain blocks',
    });
    expect(within(list).getByText(/Link broken before this record/i)).toBeInTheDocument();
    expect(
      within(list).getByText(/Disconnected after earlier break/i)
    ).toBeInTheDocument();

    const brokenBtn = screen.getByRole('button', {
      name: /#2 rec-0002 · Attached media · Broken at this record/i,
    });
    expect(brokenBtn).toHaveAttribute('aria-pressed', 'false');

    await user.click(brokenBtn);
    expect(brokenBtn).toHaveAttribute('aria-pressed', 'true');
    expect(onSelectEntry).toHaveBeenCalledTimes(1);
    expect(onSelectEntry.mock.calls[0]?.[0]?.id).toBe('rec-0002');

    const details = screen.getByRole('region', {
      name: 'Selected chain block details',
    });
    expect(details.textContent).toContain('Held image (Protected View)');
    expect(details.textContent).toContain('Media hashes: 1');
    expect(details.textContent).toContain('Hash mismatch at rec-0002.');
    expect(details.textContent).toContain('Not yet timestamped');
    expect(details.innerHTML).not.toContain('private-leak-photo.png');
  });

  it('defaults to 2D chain on narrow phone screens (<= 700px) and shows unverified status when verification is null', () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 700px)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      render(
        <EvidenceChainView
          sealedEntries={[SEALED_ENTRIES[2]!]}
          verification={null}
          receiptStatus="timestamped"
          receiptServerTime="2027-01-01T10:00:00Z"
          signerFingerprint={null}
        />
      );

      expect(screen.getByRole('button', { name: '2D chain' })).toHaveAttribute(
        'aria-pressed',
        'true'
      );
      expect(screen.getAllByText(/Not verified yet/i)).toHaveLength(2);
      expect(screen.getByText(/Signer: Unavailable/i)).toBeInTheDocument();
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });
});
