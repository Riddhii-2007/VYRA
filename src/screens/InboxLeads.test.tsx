import 'fake-indexeddb/auto';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { DEMO_INCIDENTS } from '../data/demoData';
import {
  loadEncryptedCaseState,
  loadEncryptedChainEntries,
  resetLocalVault,
  unlockVault,
} from '../storage/evidenceDb';

const TEST_PASSPHRASE = 'phase3-strong-passphrase-2027';

function mockTelegramRelayWithTwoThreatsAndOneAllow() {
  return vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          configured: true,
          botUsername: 'vyra_test_bot',
          joinLink: 'https://t.me/vyra_test_bot?start=join-p3',
          allowedChatCount: 3,
          staticAllowlistCount: 0,
          joinedChatCount: 3,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          messages: [
            {
              updateId: 101,
              messageId: 1,
              chatId: 1111,
              senderName: 'Live One',
              senderHandle: '@live_one',
              claimedAt: '2027-01-01T10:00:00Z',
              text: "I know where you study. You can't avoid me. Call 987-654-3210.",
              sourceLabel: 'Live (test bot)',
            },
            {
              updateId: 102,
              messageId: 2,
              chatId: 2222,
              senderName: 'Live Two',
              senderHandle: '@live_two',
              claimedAt: '2027-01-01T10:05:00Z',
              text: "I know your college. You can't hide from me.",
              sourceLabel: 'Live (test bot)',
            },
            {
              updateId: 103,
              messageId: 3,
              chatId: 3333,
              senderName: 'Friendly Contact',
              senderHandle: '@friend_ok',
              claimedAt: '2027-01-01T10:06:00Z',
              text: 'Hope your exam went well today!',
              sourceLabel: 'Live (test bot)',
            },
          ],
          latestUpdateId: 103,
          botUsername: 'vyra_test_bot',
          joinLink: 'https://t.me/vyra_test_bot?start=join-p3',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
}

async function enterInboxAndConnectTelegram(
  user: ReturnType<typeof userEvent.setup>
) {
  await user.click(screen.getByRole('button', { name: 'Enter VYRA ↗' }));
  await user.click(
    screen.getByRole('button', { name: 'Live Telegram (test bot)' })
  );
  const tgPanel = screen.getByLabelText('Live Telegram test-bot relay');
  await user.type(
    within(tgPanel).getByLabelText('Local relay token'),
    'mem-tg-phase3-token'
  );
  await user.click(within(tgPanel).getByRole('button', { name: 'Connect' }));
  await screen.findByRole('button', { name: /Live One/i });
}

describe('Phase 3 Possible connections (Leads only) in Inbox', () => {
  beforeEach(async () => {
    window.location.hash = '';
    localStorage.clear();
    sessionStorage.clear();
    await resetLocalVault();
  });

  it('displays live Strong lead with signals, protects held quotes, masks private details, isolates Live from Simulated, and dismisses without deleting messages', async () => {
    const user = userEvent.setup();
    const fetchSpy = mockTelegramRelayWithTwoThreatsAndOneAllow();

    try {
      render(<App requireAuthOverride />);
      await enterInboxAndConnectTelegram(user);

      // Panel is collapsed by default
      expect(
        screen.queryByRole('region', {
          name: 'Possible connections (Leads only)',
        })
      ).not.toBeInTheDocument();

      await user.click(
        screen.getByRole('button', {
          name: /Possible connections \(Leads only\)/i,
        })
      );
      const panel = screen.getByRole('region', {
        name: 'Possible connections (Leads only)',
      });
      expect(panel).toHaveTextContent(/Leads only, not proof/i);

      // Live threat lead present with Strong strength + explained signals + Live badge
      const liveLeadItem = within(panel)
        .getByText(/@live_one.*@live_two/i)
        .closest('li')!;
      expect(liveLeadItem).toHaveTextContent(/Strong lead/i);
      expect(liveLeadItem).toHaveTextContent(/Live \(test bot\)/i);
      expect(liveLeadItem).toHaveTextContent(
        /Similar wording pattern \(paraphrased\)/i
      );
      expect(liveLeadItem).toHaveTextContent(/Shared threat theme/i);
      expect(liveLeadItem).toHaveTextContent(/Appeared close together in time/i);

      // Ordinary Allow contact is NOT linked in Possible connections
      expect(panel).not.toHaveTextContent('@friend_ok');
      // Never mixes @live_one with simulated @rohan_v92 / @night_owl.404 / @kiran_watch88
      expect(panel).not.toHaveTextContent(/@live_one.*@rohan_v92/i);
      expect(panel).not.toHaveTextContent(/@live_one.*@night_owl\.404/i);

      // Held text & raw phone number MUST NOT appear before confirmation
      expect(liveLeadItem).not.toHaveTextContent("can't avoid me");
      expect(liveLeadItem).not.toHaveTextContent('987-654-3210');

      // Show quote confirmation defaults focus to Keep hidden
      const showBtns = within(liveLeadItem).getAllByRole('button', {
        name: 'Show quote',
      });
      await user.click(showBtns[0]!);
      const keepHiddenBtn = within(liveLeadItem).getByRole('button', {
        name: 'Keep hidden',
      });
      expect(keepHiddenBtn).toHaveFocus();
      await user.click(
        within(liveLeadItem).getByRole('button', { name: 'Show message' })
      );
      // Even after revealing quote, private phone number stays masked!
      expect(liveLeadItem).not.toHaveTextContent('987-654-3210');
      expect(liveLeadItem).toHaveTextContent(/phone/i);

      // Dismiss hides the lead without deleting the underlying live messages
      await user.click(
        within(liveLeadItem).getByRole('button', { name: 'Dismiss' })
      );
      expect(panel).not.toHaveTextContent(/@live_one.*@live_two/i);
      expect(
        screen.getByRole('button', { name: /Live One/i })
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /Live Two/i })
      ).toBeInTheDocument();
    } finally {
      fetchSpy.mockRestore();
    }
  }, 15_000);

  it('requires confirmation before Add to active case, persists encrypted snapshots with IMPORTED_EXPORT provenance and incidentId, and leaves Allow messages unsaved', async () => {
    const user = userEvent.setup();
    const fetchSpy = mockTelegramRelayWithTwoThreatsAndOneAllow();

    try {
      render(<App requireAuthOverride />);
      await user.click(screen.getByRole('button', { name: 'Enter VYRA ↗' }));

      // Unlock / create encrypted vault in Evidence first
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

      // Back to Inbox -> connect Telegram -> open Possible connections
      await user.click(within(nav).getByRole('button', { name: /Inbox/i }));
      await user.click(
        screen.getByRole('button', { name: 'Live Telegram (test bot)' })
      );
      const tgPanel = screen.getByLabelText('Live Telegram test-bot relay');
      await user.type(
        within(tgPanel).getByLabelText('Local relay token'),
        'mem-tg-phase3-token'
      );
      await user.click(within(tgPanel).getByRole('button', { name: 'Connect' }));
      await screen.findByRole('button', { name: /Live One/i }, { timeout: 5000 });

      await user.click(
        screen.getByRole('button', {
          name: /Possible connections \(Leads only\)/i,
        })
      );
      const panel = screen.getByRole('region', {
        name: 'Possible connections (Leads only)',
      });
      const liveLeadItem = within(panel)
        .getByText(/@live_one.*@live_two/i)
        .closest('li')!;

      // Clicking Add to active case opens confirmation (Cancel focused by default)
      await user.click(
        within(liveLeadItem).getByRole('button', { name: 'Add to active case' })
      );
      const confirmGroup = within(liveLeadItem).getByRole('group', {
        name: 'Confirm adding lead to active case',
      });
      const cancelBtn = within(confirmGroup).getByRole('button', {
        name: 'Cancel',
      });
      expect(cancelBtn).toHaveFocus();
      await user.click(cancelBtn);

      // Nothing persisted after Cancel
      const unlockedCheck = await unlockVault(TEST_PASSPHRASE);
      expect(await loadEncryptedChainEntries(unlockedCheck.key)).toHaveLength(0);

      // Confirm Add to active case persists BOTH live messages + exact incidentId + provenance
      await user.click(
        within(liveLeadItem).getByRole('button', { name: 'Add to active case' })
      );
      await user.click(
        within(liveLeadItem).getByRole('button', {
          name: 'Confirm add to case',
        })
      );

      await waitFor(async () => {
        const entries = await loadEncryptedChainEntries(unlockedCheck.key);
        expect(entries).toHaveLength(2);
      });

      const savedEntries = await loadEncryptedChainEntries(unlockedCheck.key);
      for (const entry of savedEntries) {
        expect(entry.payload.incidentId).toBe(DEMO_INCIDENTS[0]!.id);
        expect(entry.payload.provenanceLevel).toBe('IMPORTED_EXPORT');
      }

      const savedState = await loadEncryptedCaseState(unlockedCheck.key);
      expect(
        Object.keys(savedState?.savedLiveMessages ?? {}).sort()
      ).toEqual(['msg-tg-1111-1', 'msg-tg-2222-2']);
      // Ordinary Allow contact message MUST NOT be persisted
      expect(savedState?.savedLiveMessages?.['msg-tg-3333-3']).toBeUndefined();
    } finally {
      fetchSpy.mockRestore();
    }
  }, 20_000);

  it('requires confirmation before Create new case and keeps the new case isolated from existing cases', async () => {
    const user = userEvent.setup();
    const fetchSpy = mockTelegramRelayWithTwoThreatsAndOneAllow();

    try {
      render(<App requireAuthOverride />);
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

      await user.click(within(nav).getByRole('button', { name: /Inbox/i }));
      await user.click(
        screen.getByRole('button', { name: 'Live Telegram (test bot)' })
      );
      const tgPanel = screen.getByLabelText('Live Telegram test-bot relay');
      await user.type(
        within(tgPanel).getByLabelText('Local relay token'),
        'mem-tg-phase3-token'
      );
      await user.click(within(tgPanel).getByRole('button', { name: 'Connect' }));
      await screen.findByRole('button', { name: /Live One/i }, { timeout: 5000 });

      await user.click(
        screen.getByRole('button', {
          name: /Possible connections \(Leads only\)/i,
        })
      );
      const panel = screen.getByRole('region', {
        name: 'Possible connections (Leads only)',
      });
      const liveLeadItem = within(panel)
        .getByText(/@live_one.*@live_two/i)
        .closest('li')!;

      await user.click(
        within(liveLeadItem).getByRole('button', { name: 'Create new case' })
      );
      const confirmGroup = within(liveLeadItem).getByRole('group', {
        name: 'Confirm creating new case from lead',
      });
      expect(
        within(confirmGroup).getByRole('button', { name: 'Cancel' })
      ).toHaveFocus();

      const titleInput = within(confirmGroup).getByLabelText('New case title');
      await user.clear(titleInput);
      await user.type(titleInput, 'Telegram stalking lead');
      await user.click(
        within(confirmGroup).getByRole('button', {
          name: 'Confirm create case',
        })
      );

      const unlocked = await unlockVault(TEST_PASSPHRASE);
      await waitFor(async () => {
        const entries = await loadEncryptedChainEntries(unlocked.key);
        expect(entries).toHaveLength(2);
      });

      const savedState = await loadEncryptedCaseState(unlocked.key);
      expect(savedState?.cases).toHaveLength(2);
      const originalCase = savedState!.cases!.find(
        (c) => c.id === DEMO_INCIDENTS[0]!.id
      )!;
      const newCase = savedState!.cases!.find(
        (c) => c.title === 'Telegram stalking lead'
      )!;
      expect(originalCase.messageIds).not.toContain('msg-tg-1111-1');
      expect(originalCase.messageIds).not.toContain('msg-tg-2222-2');
      expect(newCase.messageIds.sort()).toEqual([
        'msg-tg-1111-1',
        'msg-tg-2222-2',
      ]);
      expect(savedState!.activeCaseId).toBe(newCase.id);

      const entries = await loadEncryptedChainEntries(unlocked.key);
      for (const entry of entries) {
        expect(entry.payload.incidentId).toBe(newCase.id);
        expect(entry.payload.provenanceLevel).toBe('IMPORTED_EXPORT');
      }
      // Allow message never persisted
      expect(savedState?.savedLiveMessages?.['msg-tg-3333-3']).toBeUndefined();
    } finally {
      fetchSpy.mockRestore();
    }
  }, 20_000);
});
