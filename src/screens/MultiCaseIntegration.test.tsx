import 'fake-indexeddb/auto';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { DEMO_ACCOUNTS, DEMO_INCIDENTS, DEMO_MESSAGES } from '../data/demoData';
import { analyzeMessagesWithRules } from '../detection/rules';
import { computeAccountLinks } from '../linking/accountLinker';
import { AttackGraphScreen } from './AttackGraphScreen';
import { EvidenceScreen } from './EvidenceScreen';
import type { EvidenceRecord, Message } from '../types/domain';
import {
  loadEncryptedChainEntries,
  resetLocalVault,
  unlockVault,
} from '../storage/evidenceDb';

const TEST_PASSPHRASE = 'phase4-strong-passphrase-2027';

function mockTelegramRelayTwoThreats() {
  return vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          configured: true,
          botUsername: 'vyra_test_bot',
          joinLink: 'https://t.me/vyra_test_bot?start=join-p4',
          allowedChatCount: 2,
          staticAllowlistCount: 0,
          joinedChatCount: 2,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          messages: [
            {
              updateId: 201,
              messageId: 1,
              chatId: 4444,
              senderName: 'Account Alpha',
              senderHandle: '@alpha_tg',
              claimedAt: '2027-01-01T14:00:00Z',
              text: "I know where you study. You can't avoid me. Call 987-654-3210.",
              sourceLabel: 'Live (test bot)',
            },
            {
              updateId: 202,
              messageId: 2,
              chatId: 5555,
              senderName: 'Account Beta',
              senderHandle: '@beta_tg',
              claimedAt: '2027-01-01T14:04:00Z',
              text: "I know your college. You can't hide from me.",
              sourceLabel: 'Live (test bot)',
            },
          ],
          latestUpdateId: 202,
          botUsername: 'vyra_test_bot',
          joinLink: 'https://t.me/vyra_test_bot?start=join-p4',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
}

describe('Phase 4 multi-case Case, Evidence provenance, and Attack Graph integration', () => {
  beforeEach(async () => {
    window.location.hash = '';
    localStorage.clear();
    sessionStorage.clear();
    await resetLocalVault();
  });

  it('switches between isolated cases, creates a new case, preserves chain validity, and clears snapshots on Quick hide', async () => {
    const user = userEvent.setup();
    const fetchSpy = mockTelegramRelayTwoThreats();

    try {
      render(<App requireAuthOverride />);
      await user.click(screen.getByRole('button', { name: 'Enter VYRA ↗' }));

      // Create encrypted vault first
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

      // Connect Telegram -> Inbox -> create a new isolated case from the live lead
      await user.click(within(nav).getByRole('button', { name: /Inbox/i }));
      await user.click(
        screen.getByRole('button', { name: 'Live Telegram (test bot)' })
      );
      const tgPanel = screen.getByLabelText('Live Telegram test-bot relay');
      await user.type(
        within(tgPanel).getByLabelText('Local relay token'),
        'mem-tg-phase4-token'
      );
      await user.click(within(tgPanel).getByRole('button', { name: 'Connect' }));
      await screen.findByRole('button', { name: /Account Alpha/i }, { timeout: 5000 });

      await user.click(
        screen.getByRole('button', {
          name: /Possible connections \(Leads only\)/i,
        })
      );
      const leadsPanel = screen.getByRole('region', {
        name: 'Possible connections (Leads only)',
      });
      const leadItem = within(leadsPanel)
        .getByText(/@alpha_tg.*@beta_tg/i)
        .closest('li')!;
      await user.click(
        within(leadItem).getByRole('button', { name: 'Create new case' })
      );
      const confirmGroup = within(leadItem).getByRole('group', {
        name: 'Confirm creating new case from lead',
      });
      const titleInput = within(confirmGroup).getByLabelText('New case title');
      await user.clear(titleInput);
      await user.type(titleInput, 'Live TG Case');
      await user.click(
        within(confirmGroup).getByRole('button', {
          name: 'Confirm create case',
        })
      );

      // Go to Case screen -> active case is Live TG Case (2 msgs, zero demo messages)
      await user.click(within(nav).getByRole('button', { name: /Case/i }));
      const selector = (await screen.findByLabelText(
        /Active case/i,
        {},
        { timeout: 5000 }
      )) as HTMLSelectElement;
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Live TG Case' })
      ).toBeInTheDocument();
      expect(await screen.findByText(/2 saved messages/i)).toBeInTheDocument();
      expect(screen.queryByText(/@rohan_v92/i)).not.toBeInTheDocument();

      // Switch back to demo case -> sees 10 demo messages and ZERO live TG messages
      await user.selectOptions(selector, DEMO_INCIDENTS[0]!.id);
      expect(
        screen.getByRole('heading', {
          level: 1,
          name: DEMO_INCIDENTS[0]!.title,
        })
      ).toBeInTheDocument();
      expect(screen.getByText(/10 saved messages/i)).toBeInTheDocument();
      expect(screen.queryByText(/@alpha_tg/i)).not.toBeInTheDocument();

      // Create a third empty case directly from CaseScreen
      await user.click(screen.getByRole('button', { name: 'New case' }));
      const newCaseForm = screen.getByRole('group', {
        name: 'Create a new case',
      });
      expect(
        within(newCaseForm).getByRole('button', { name: 'Cancel' })
      ).toHaveFocus();
      await user.type(
        within(newCaseForm).getByLabelText('New case title'),
        'Empty Draft Case'
      );
      await user.click(
        within(newCaseForm).getByRole('button', { name: 'Create case' })
      );
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Empty Draft Case' })
      ).toBeInTheDocument();
      expect(
        screen.getByText('No messages saved in this case yet')
      ).toBeInTheDocument();

      // Switch back to Live TG Case -> Evidence shows Imported provenance + valid chain
      await user.selectOptions(
        screen.getByLabelText(/Active case/i),
        Array.from((screen.getByLabelText(/Active case/i) as HTMLSelectElement).options).find(
          (o) => o.text.includes('Live TG Case')
        )!.value
      );
      await user.click(within(nav).getByRole('button', { name: /Evidence/i }));
      await waitFor(() => {
        expect(
          screen.getByText(/Append-only chain valid \(2 sealed entries\)/i)
        ).toBeInTheDocument();
      });
      expect(
        screen.getAllByText('Imported from relay or export').length
      ).toBeGreaterThan(0);

      // Quick hide locks vault & clears decrypted snapshots from memory
      await user.click(screen.getByRole('button', { name: 'Quick hide' }));
      expect(document.title).toBe('Notes');
      await user.click(screen.getByRole('button', { name: 'Return' }));
      expect(
        screen.queryByText(/@alpha_tg/i)
      ).not.toBeInTheDocument();

      // Chain remains intact in IndexedDB after Quick hide
      const unlocked = await unlockVault(TEST_PASSPHRASE);
      const entries = await loadEncryptedChainEntries(unlocked.key);
      expect(entries).toHaveLength(2);
    } finally {
      fetchSpy.mockRestore();
    }
  }, 25_000);

  it('displays understandable provenance labels for SIMULATED_CAPTURE, IMPORTED_EXPORT, and USER_SUBMITTED without leaking PII', async () => {
    const user = userEvent.setup();
    const records: EvidenceRecord[] = [
      {
        id: 'ev-sim',
        incidentId: 'inc-1',
        sourceType: 'message',
        sourceId: 'm-sim',
        claimedAt: '2027-01-01T10:00:00Z',
        importedAt: '2027-01-01T10:01:00Z',
        recordHash: null,
        previousHash: null,
        mediaHashes: {},
        verificationState: null,
        timestampReceiptState: null,
        isSimulated: true,
        provenanceLevel: 'SIMULATED_CAPTURE',
      },
      {
        id: 'ev-imp',
        incidentId: 'inc-1',
        sourceType: 'message',
        sourceId: 'm-imp',
        claimedAt: '2027-01-01T10:02:00Z',
        importedAt: '2027-01-01T10:03:00Z',
        recordHash: null,
        previousHash: null,
        mediaHashes: {},
        verificationState: null,
        timestampReceiptState: null,
        isSimulated: false,
        provenanceLevel: 'IMPORTED_EXPORT',
      },
      {
        id: 'ev-usr',
        incidentId: 'inc-1',
        sourceType: 'media',
        sourceId: 'm-usr',
        claimedAt: '2027-01-01T10:04:00Z',
        importedAt: '2027-01-01T10:05:00Z',
        recordHash: null,
        previousHash: null,
        mediaHashes: {},
        verificationState: null,
        timestampReceiptState: null,
        isSimulated: false,
        provenanceLevel: 'USER_SUBMITTED',
      },
    ];

    render(
      <EvidenceScreen
        records={records}
        accounts={DEMO_ACCOUNTS}
        messages={DEMO_MESSAGES}
        media={[]}
      />
    );

    expect(screen.getAllByText(/Simulated capture/i).length).toBeGreaterThan(0);
    expect(
      screen.getAllByText(/Imported from relay or export/i).length
    ).toBeGreaterThan(0);
    expect(screen.getAllByText(/Entered by you/i).length).toBeGreaterThan(0);

    // Details drawer displays explicit Provenance field
    const btns = screen.getAllByRole('button', { name: 'ev-imp' });
    await user.click(btns[0]!);
    const drawer = screen.getByLabelText('Details for ev-imp');
    expect(within(drawer).getByText('Provenance')).toBeInTheDocument();
    expect(
      within(drawer).getByText('Imported from relay or export')
    ).toBeInTheDocument();
  });

  it('explains shared_threat_theme and fuzzy_wording signals in Attack Graph while keeping held text hidden and masked', async () => {
    const user = userEvent.setup();
    const liveAccounts = [
      {
        id: 'acc-tg-a',
        handle: '@alpha_tg',
        displayName: 'Alpha',
        platform: 'Telegram (test bot)',
        contextNote: 'Live (test bot)',
        createdAt: '2027-01-01T10:00:00Z',
        isSimulated: false,
        sourceLabel: 'Live (test bot)' as const,
      },
      {
        id: 'acc-tg-b',
        handle: '@beta_tg',
        displayName: 'Beta',
        platform: 'Telegram (test bot)',
        contextNote: 'Live (test bot)',
        createdAt: '2027-01-01T10:04:00Z',
        isSimulated: false,
        sourceLabel: 'Live (test bot)' as const,
      },
    ];
    const liveMessages: Message[] = [
      {
        id: 'tg-a1',
        accountId: 'acc-tg-a',
        threadId: 'thr-a',
        direction: 'incoming',
        text: "I know where you study. You can't avoid me. Call 987-654-3210.",
        language: 'en',
        claimedAt: '2027-01-01T10:00:00Z',
        importedAt: '2027-01-01T10:00:05Z',
        mediaIds: [],
        replyToId: null,
        analysisStatus: 'not_analysed',
        triageAction: null,
        isSimulated: false,
        sourceLabel: 'Live (test bot)',
      },
      {
        id: 'tg-b1',
        accountId: 'acc-tg-b',
        threadId: 'thr-b',
        direction: 'incoming',
        text: "I know your college. You can't hide from me.",
        language: 'en',
        claimedAt: '2027-01-01T10:04:00Z',
        importedAt: '2027-01-01T10:04:05Z',
        mediaIds: [],
        replyToId: null,
        analysisStatus: 'not_analysed',
        triageAction: null,
        isSimulated: false,
        sourceLabel: 'Live (test bot)',
      },
    ];
    const det = new Map(
      analyzeMessagesWithRules(liveMessages).map((r) => [r.messageId, r])
    );
    const links = computeAccountLinks(liveMessages, [], det, new Set());
    const liveIncident = {
      id: 'case-graph-live',
      title: 'Live Graph Case',
      summary: 'Live test case',
      status: 'open' as const,
      accountIds: ['acc-tg-a', 'acc-tg-b'],
      messageIds: ['tg-a1', 'tg-b1'],
      mediaIds: [],
      openedAt: '2027-01-01T10:00:00Z',
      updatedAt: '2027-01-01T10:04:00Z',
      userNote: '',
      isSimulated: false,
    };

    render(
      <AttackGraphScreen
        incident={liveIncident}
        accounts={liveAccounts}
        messages={liveMessages}
        media={[]}
        accountLinks={links}
        detectionResults={det}
        releasedMessageIds={new Set()}
        onBackToCase={vi.fn()}
      />
    );

    const leadBtn = await screen.findByRole(
      'button',
      { name: /@alpha_tg and @beta_tg.*Strong lead/i },
      { timeout: 3000 }
    );
    await user.click(leadBtn);

    const details = screen.getByLabelText('Selected lead details');
    expect(details).toHaveTextContent(/Leads only, not proof/i);
    expect(details).toHaveTextContent(/Shared threat theme/i);
    expect(details).toHaveTextContent(
      /same harassment rule theme/i
    );
    expect(details).toHaveTextContent(
      /Paraphrased wording matched after masking private details/i
    );
    // Held text and raw phone number stay hidden before confirmation
    expect(details).not.toHaveTextContent("can't avoid me");
    expect(details).not.toHaveTextContent('987-654-3210');

    // Confirming Show quote reveals masked excerpt (phone stays masked)
    await user.click(
      within(details).getByRole('button', { name: 'Show quote' })
    );
    expect(
      within(details).getByRole('button', { name: 'Keep hidden' })
    ).toHaveFocus();
    await user.click(
      within(details).getByRole('button', { name: 'Show message' })
    );
    expect(details).not.toHaveTextContent('987-654-3210');
    expect(details).toHaveTextContent(/phone/i);
  });

  it('clears saved live snapshots from memory on auto-lock while keeping the encrypted chain intact', async () => {
    const user = userEvent.setup();
    const fetchSpy = mockTelegramRelayTwoThreats();
    let fakeNow = Date.now();
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);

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
        'mem-tg-phase4-autolock'
      );
      await user.click(within(tgPanel).getByRole('button', { name: 'Connect' }));
      await screen.findByRole(
        'button',
        { name: /Account Alpha/i },
        { timeout: 5000 }
      );

      await user.click(
        screen.getByRole('button', {
          name: /Possible connections \(Leads only\)/i,
        })
      );
      const leadsPanel = screen.getByRole('region', {
        name: 'Possible connections (Leads only)',
      });
      const leadItem = within(leadsPanel)
        .getByText(/@alpha_tg.*@beta_tg/i)
        .closest('li')!;
      await user.click(
        within(leadItem).getByRole('button', { name: 'Create new case' })
      );
      const confirmGroup = within(leadItem).getByRole('group', {
        name: 'Confirm creating new case from lead',
      });
      const titleInput = within(confirmGroup).getByLabelText('New case title');
      await user.clear(titleInput);
      await user.type(titleInput, 'Auto-lock Test Case');
      await user.click(
        within(confirmGroup).getByRole('button', {
          name: 'Confirm create case',
        })
      );

      await user.click(within(nav).getByRole('button', { name: /Case/i }));
      expect(await screen.findByText(/2 saved messages/i)).toBeInTheDocument();
      expect(screen.getAllByText(/@alpha_tg/i).length).toBeGreaterThan(0);
      // Wait for the in-flight queued save (including verifyEvidenceChain) to finish
      // before simulating the user leaving the app idle for 4 minutes.
      await waitFor(() => {
        expect(screen.getByRole('status')).toHaveTextContent(
          /Created new case "Auto-lock Test Case" with 2 messages\./i
        );
      });

      // Simulate inactivity exceeding the 3-minute auto-lock timeout
      fakeNow += 240_000;
      document.dispatchEvent(new Event('visibilitychange'));

      await waitFor(() => {
        expect(screen.getByRole('status')).toHaveTextContent(
          /Locked after inactivity/i
        );
      });
      await waitFor(() => {
        expect(screen.queryByText(/@alpha_tg/i)).not.toBeInTheDocument();
        expect(screen.queryByText(/2 saved messages/i)).not.toBeInTheDocument();
      });

      const unlocked = await unlockVault(TEST_PASSPHRASE);
      const entries = await loadEncryptedChainEntries(unlocked.key);
      expect(entries).toHaveLength(2);
    } finally {
      nowSpy.mockRestore();
      fetchSpy.mockRestore();
    }
  }, 25_000);
});
