import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App';
import { appendChainEntry } from '../crypto/chain';
import {
  commitCaseWriteTransaction,
  initializeVault,
  loadEncryptedCaseState,
  loadEncryptedChainEntries,
  loadSignedSummary,
  resetLocalVault,
} from './evidenceDb';

const TEST_PASSPHRASE = 'strong-vault-passphrase-2026';

describe('IndexedDB vault integration tests (fake-indexeddb)', () => {
  beforeEach(async () => {
    window.location.hash = '';
    await resetLocalVault();
  });

  it('persists two quick removals computed sequentially from latest state', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<App />);

    // Enter app -> Evidence -> create encrypted vault
    await user.click(screen.getByRole('button', { name: 'Enter VYRA ↗' }));
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    await user.click(within(nav).getByRole('button', { name: /Evidence/i }));

    await user.type(
      await screen.findByLabelText('Vault passphrase', {}, { timeout: 5000 }),
      TEST_PASSPHRASE
    );
    await user.click(screen.getByRole('button', { name: 'Set passphrase' }));
    await waitFor(() => {
      expect(
        screen.getByText('Encrypted evidence vault unlocked')
      ).toBeInTheDocument();
    });

    // Go to Case and trigger two quick consecutive removals of different messages before waiting
    await user.click(within(nav).getByRole('button', { name: /Case/i }));
    const reader = await screen.findByRole(
      'article',
      { name: 'Selected saved message' },
      { timeout: 5000 }
    );
    await user.click(
      within(reader).getByRole('button', { name: 'Remove from case' })
    );
    await user.click(within(reader).getByRole('button', { name: 'Next' }));
    await user.click(
      within(reader).getByRole('button', { name: 'Remove from case' })
    );

    await waitFor(() => {
      expect(within(nav).getByRole('button', { name: /Case/i })).toHaveTextContent(
        '8'
      );
    });

    // Simulate full page refresh: unmount, remount, unlock
    unmount();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Enter VYRA ↗' }));
    const nav2 = screen.getByRole('navigation', { name: 'Primary' });
    await user.click(within(nav2).getByRole('button', { name: /Evidence/i }));
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Unlock vault' })
      ).toBeInTheDocument();
    });
    await user.type(
      screen.getByLabelText('Vault passphrase'),
      TEST_PASSPHRASE
    );
    await user.click(screen.getByRole('button', { name: 'Unlock vault' }));
    await waitFor(() => {
      expect(
        screen.getByText('Encrypted evidence vault unlocked')
      ).toBeInTheDocument();
    });

    expect(within(nav2).getByRole('button', { name: /Case/i })).toHaveTextContent(
      '8'
    );
    expect(screen.getByText(/Append-only chain valid \(2 sealed entries\)/i)).toBeInTheDocument();
  }, 20_000);

  it('blocks writes, sealing, timestamping, and export after failed check and stays failed after refresh', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<App />);

    await user.click(screen.getByRole('button', { name: 'Enter VYRA ↗' }));
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    await user.click(within(nav).getByRole('button', { name: /Evidence/i }));

    await user.type(
      await screen.findByLabelText('Vault passphrase', {}, { timeout: 5000 }),
      TEST_PASSPHRASE
    );
    await user.click(screen.getByRole('button', { name: 'Set passphrase' }));
    await waitFor(() => {
      expect(screen.getByText('Encrypted evidence vault unlocked')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Seal chain' }));
    await waitFor(() => {
      expect(screen.getByText(/Append-only chain valid/i)).toBeInTheDocument();
    });

    // Tamper directly with IndexedDB by deleting the signed summary
    const rawDb = new Dexie('vyra_evidence_vault');
    rawDb.version(2).stores({
      vaultMeta: 'id',
      signingKeys: 'id',
      entries: 'id, sequenceIndex',
      caseState: 'id',
      receipts: 'id',
      signedSummary: 'id',
    });
    await rawDb.open();
    await rawDb.table('signedSummary').delete('latest');
    rawDb.close();

    // Refresh #1 -> unlock -> failed check blocks everything
    unmount();
    const { unmount: unmount2 } = render(<App />);
    await user.click(screen.getByRole('button', { name: 'Enter VYRA ↗' }));
    const nav2 = screen.getByRole('navigation', { name: 'Primary' });
    await user.click(within(nav2).getByRole('button', { name: /Evidence/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Unlock vault' })).toBeInTheDocument();
    });
    await user.type(screen.getByLabelText('Vault passphrase'), TEST_PASSPHRASE);
    await user.click(screen.getByRole('button', { name: 'Unlock vault' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        /without a stored signed summary/i
      );
    });

    expect(screen.getByRole('button', { name: 'Seal chain' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Retry timestamp' })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Export encrypted pack' })
    ).toBeDisabled();

    // Case mutation is blocked
    await user.click(within(nav2).getByRole('button', { name: /Case/i }));
    expect(within(nav2).getByRole('button', { name: /Case/i })).toHaveTextContent('10');
    const reader = await screen.findByRole(
      'article',
      { name: 'Selected saved message' },
      { timeout: 5000 }
    );
    await user.click(
      within(reader).getByRole('button', { name: 'Remove from case' })
    );
    expect(within(nav2).getByRole('button', { name: /Case/i })).toHaveTextContent('10');
    expect(screen.getByRole('status')).toHaveTextContent(
      /Vault integrity check failed/i
    );

    // Refresh #2 -> unlock -> STILL fails (never auto-healed silently)
    unmount2();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Enter VYRA ↗' }));
    const nav3 = screen.getByRole('navigation', { name: 'Primary' });
    await user.click(within(nav3).getByRole('button', { name: /Evidence/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Unlock vault' })).toBeInTheDocument();
    });
    await user.type(screen.getByLabelText('Vault passphrase'), TEST_PASSPHRASE);
    await user.click(screen.getByRole('button', { name: 'Unlock vault' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        /without a stored signed summary/i
      );
    });
    expect(screen.getByRole('button', { name: 'Seal chain' })).toBeDisabled();
  }, 25_000);

  it('rolls back case state, chain row, and signed summary together when a chain write fails', async () => {
    const { key, signingKeyPair } = await initializeVault(TEST_PASSPHRASE);

    const firstEntry = await appendChainEntry([], {
      id: 'rec-0001',
      entryType: 'add_message',
      targetId: 'msg-003',
      claimedAt: '2026-12-19T18:05:00+05:30',
      importedAt: '2026-12-20T09:11:00+05:30',
      payload: { text: 'Initial message' },
      mediaHashes: {},
    });

    await commitCaseWriteTransaction(
      key,
      signingKeyPair,
      {
        messageIds: ['msg-003'],
        userNote: 'Original note',
        updatedAt: '2026-12-25T06:00:00Z',
        attachedMediaHashes: {},
      },
      [firstEntry],
      1,
      firstEntry.recordHash
    );

    // Attempt a write whose chain row collides on permanent ID 'rec-0001'
    const collidingEntry = await appendChainEntry([firstEntry], {
      id: 'rec-0001',
      entryType: 'remove_message',
      targetId: 'msg-003',
      claimedAt: null,
      importedAt: '2026-12-25T06:05:00Z',
      payload: { reason: 'Should roll back' },
      mediaHashes: {},
    });

    await expect(
      commitCaseWriteTransaction(
        key,
        signingKeyPair,
        {
          messageIds: [],
          userNote: 'Should NOT persist after rollback',
          updatedAt: '2026-12-25T06:05:00Z',
          attachedMediaHashes: {},
        },
        [collidingEntry],
        2,
        collidingEntry.recordHash
      )
    ).rejects.toThrow();

    // Confirm all three tables stayed at the original committed state
    const afterCase = await loadEncryptedCaseState(key);
    const afterEntries = await loadEncryptedChainEntries(key);
    const afterSummary = await loadSignedSummary();

    expect(afterCase?.messageIds).toEqual(['msg-003']);
    expect(afterCase?.userNote).toBe('Original note');
    expect(afterEntries).toHaveLength(1);
    expect(afterEntries[0]!.recordHash).toBe(firstEntry.recordHash);
    expect(afterSummary?.recordCount).toBe(1);
    expect(afterSummary?.latestHash).toBe(firstEntry.recordHash);
  }, 15_000);
});
