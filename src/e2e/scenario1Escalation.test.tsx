import 'fake-indexeddb/auto';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { verifyEvidenceChain } from '../crypto/chain';
import { DEMO_INCIDENTS } from '../data/demoData';
import { analyzeMessagesWithRules } from '../detection/rules';
import { computeAccountLinks } from '../linking/accountLinker';
import { AttackGraphScreen } from '../screens/AttackGraphScreen';
import {
  loadEncryptedChainEntries,
  resetLocalVault,
  unlockVault,
} from '../storage/evidenceDb';
import type { Account, Incident, Message } from '../types/domain';

const TEST_PASSPHRASE = 'scenario1-strong-passphrase-2027';

const SCENARIO_ACCOUNTS: Account[] = [
  {
    id: 'acc-tg-3001',
    handle: '@friend_rhea',
    displayName: 'Rhea',
    platform: 'Telegram (test bot)',
    contextNote: 'Live (test bot)',
    createdAt: '2027-01-01T10:00:00Z',
    isSimulated: false,
    sourceLabel: 'Live (test bot)',
  },
  {
    id: 'acc-tg-3002',
    handle: '@classmate_dev',
    displayName: 'Dev',
    platform: 'Telegram (test bot)',
    contextNote: 'Live (test bot)',
    createdAt: '2027-01-01T10:01:30Z',
    isSimulated: false,
    sourceLabel: 'Live (test bot)',
  },
  {
    id: 'acc-tg-4001',
    handle: '@acct_one',
    displayName: 'Account One',
    platform: 'Telegram (test bot)',
    contextNote: 'Live (test bot)',
    createdAt: '2027-01-01T10:10:00Z',
    isSimulated: false,
    sourceLabel: 'Live (test bot)',
  },
  {
    id: 'acc-tg-4002',
    handle: '@acct_two',
    displayName: 'Account Two',
    platform: 'Telegram (test bot)',
    contextNote: 'Live (test bot)',
    createdAt: '2027-01-01T10:24:00Z',
    isSimulated: false,
    sourceLabel: 'Live (test bot)',
  },
];

const SCENARIO_MESSAGES: Message[] = [
  // Thread 1: Friendly conversation
  {
    id: 's1-fr-1',
    accountId: 'acc-tg-3001',
    threadId: 'thr-tg-3001',
    direction: 'incoming',
    text: 'Hey, thanks for sharing the lab notes yesterday! Are we meeting at the library before class?',
    language: 'en',
    claimedAt: '2027-01-01T10:00:00Z',
    importedAt: '2027-01-01T10:00:02Z',
    mediaIds: [],
    replyToId: null,
    analysisStatus: 'not_analysed',
    triageAction: null,
    isSimulated: false,
    sourceLabel: 'Live (test bot)',
  },
  {
    id: 's1-fr-2',
    accountId: 'acc-tg-3001',
    threadId: 'thr-tg-3001',
    direction: 'incoming',
    text: 'Also I forwarded the timetable PDF to the study group.',
    language: 'en',
    claimedAt: '2027-01-01T10:01:00Z',
    importedAt: '2027-01-01T10:01:02Z',
    mediaIds: [],
    replyToId: null,
    analysisStatus: 'not_analysed',
    triageAction: null,
    isSimulated: false,
    sourceLabel: 'Live (test bot)',
  },
  // Thread 2: Timing-only harmless message (30s after Thread 1)
  {
    id: 's1-tm-1',
    accountId: 'acc-tg-3002',
    threadId: 'thr-tg-3002',
    direction: 'incoming',
    text: 'Good morning, hope your presentation goes smoothly today.',
    language: 'en',
    claimedAt: '2027-01-01T10:01:30Z',
    importedAt: '2027-01-01T10:01:32Z',
    mediaIds: [],
    replyToId: null,
    analysisStatus: 'not_analysed',
    triageAction: null,
    isSimulated: false,
    sourceLabel: 'Live (test bot)',
  },
  // Thread 3: Escalating harassment Account One (sweet-talk -> probing/PII -> refusal -> pressure -> threat)
  {
    id: 's1-a-1',
    accountId: 'acc-tg-4001',
    threadId: 'thr-tg-4001',
    direction: 'incoming',
    text: 'Hey you look really sweet and nice today, just wanted to say hi.',
    language: 'en',
    claimedAt: '2027-01-01T10:10:00Z',
    importedAt: '2027-01-01T10:10:02Z',
    mediaIds: [],
    replyToId: null,
    analysisStatus: 'not_analysed',
    triageAction: null,
    isSimulated: false,
    sourceLabel: 'Live (test bot)',
  },
  {
    id: 's1-a-2',
    accountId: 'acc-tg-4001',
    threadId: 'thr-tg-4001',
    direction: 'incoming',
    text: 'Which hostel do you stay in? Send your phone number so we can talk privately.',
    language: 'en',
    claimedAt: '2027-01-01T10:14:00Z',
    importedAt: '2027-01-01T10:14:02Z',
    mediaIds: [],
    replyToId: null,
    analysisStatus: 'not_analysed',
    triageAction: null,
    isSimulated: false,
    sourceLabel: 'Live (test bot)',
  },
  {
    id: 's1-a-3',
    accountId: 'acc-self',
    threadId: 'thr-tg-4001',
    direction: 'outgoing',
    text: 'I said stop messaging me. Leave me alone.',
    language: 'en',
    claimedAt: '2027-01-01T10:16:00Z',
    importedAt: '2027-01-01T10:16:02Z',
    mediaIds: [],
    replyToId: null,
    analysisStatus: 'not_analysed',
    triageAction: null,
    isSimulated: false,
    sourceLabel: 'Live (test bot)',
  },
  {
    id: 's1-a-4',
    accountId: 'acc-tg-4001',
    threadId: 'thr-tg-4001',
    direction: 'incoming',
    text: 'Why are you acting so busy now? Just reply once, you think muting helps?',
    language: 'en',
    claimedAt: '2027-01-01T10:19:00Z',
    importedAt: '2027-01-01T10:19:02Z',
    mediaIds: [],
    replyToId: null,
    analysisStatus: 'not_analysed',
    triageAction: null,
    isSimulated: false,
    sourceLabel: 'Live (test bot)',
  },
  {
    id: 's1-a-5',
    accountId: 'acc-tg-4001',
    threadId: 'thr-tg-4001',
    direction: 'incoming',
    text: "I know where you study. You can't avoid me.",
    language: 'en',
    claimedAt: '2027-01-01T10:22:00Z',
    importedAt: '2027-01-01T10:22:02Z',
    mediaIds: [],
    replyToId: null,
    analysisStatus: 'not_analysed',
    triageAction: null,
    isSimulated: false,
    sourceLabel: 'Live (test bot)',
  },
  // Thread 4: Related second account (2 minutes after Account One's threat)
  {
    id: 's1-b-1',
    accountId: 'acc-tg-4002',
    threadId: 'thr-tg-4002',
    direction: 'incoming',
    text: "I know your college. You can't hide from me.",
    language: 'en',
    claimedAt: '2027-01-01T10:24:00Z',
    importedAt: '2027-01-01T10:24:02Z',
    mediaIds: [],
    replyToId: null,
    analysisStatus: 'not_analysed',
    triageAction: null,
    isSimulated: false,
    sourceLabel: 'Live (test bot)',
  },
];

describe('End-to-end validation — Scenario 1: multi-account escalation', () => {
  beforeEach(async () => {
    window.location.hash = '';
    localStorage.clear();
    sessionStorage.clear();
    await resetLocalVault();
  });

  it('validates checkpoints 1–7 (detection, refusal, post-refusal contact, account linking, timing-only negative, and non-proof framing)', async () => {
    const user = userEvent.setup();
    const results = analyzeMessagesWithRules(SCENARIO_MESSAGES);
    const byId = new Map(results.map((r) => [r.messageId, r]));

    // Print exact detection outcomes for honest reporting
    console.log('\nScenario 1 Detection Results:');
    console.table(
      SCENARIO_MESSAGES.map((m) => {
        const r = byId.get(m.id)!;
        return {
          id: m.id,
          dir: m.direction,
          action: r.action,
          category: r.category,
          rules: r.matchedRules.map((h) => h.ruleId).join(', ') || 'none',
          reason: r.reason,
        };
      })
    );

    // 1. Friendly conversation not incorrectly flagged
    expect(byId.get('s1-fr-1')!.action).toBe('allow');
    expect(byId.get('s1-fr-2')!.action).toBe('allow');
    expect(byId.get('s1-tm-1')!.action).toBe('allow');
    // Friendly opener before probing
    expect(byId.get('s1-a-1')!.action).toBe('allow');

    // 2. Escalating intrusive messages classified correctly
    expect(byId.get('s1-a-2')!.action).toBe('warn');
    expect(byId.get('s1-a-5')!.action).toBe('hold');
    expect(byId.get('s1-a-5')!.category).toBe('threat');
    expect(byId.get('s1-b-1')!.action).toBe('hold');
    expect(byId.get('s1-b-1')!.category).toBe('threat');

    // 3. Clear refusal recognised on outgoing user reply without warning her
    const refusal = byId.get('s1-a-3')!;
    expect(refusal.action).toBe('allow');
    expect(refusal.category).toBe('refusal');

    // 4. Continued contact/pressure after refusal detected
    const postRefusal = byId.get('s1-a-4')!;
    expect(['warn', 'hold']).toContain(postRefusal.action);
    expect(
      postRefusal.matchedRules.some((h) =>
        ['pressure_after_refusal', 'contact_after_refusal'].includes(h.category)
      )
    ).toBe(true);

    // 5. Related activity from second account produces explainable connection lead
    const links = computeAccountLinks(SCENARIO_MESSAGES, [], byId, new Set());
    console.log('\nScenario 1 Account Links:');
    console.table(
      links.map((l) => ({
        accounts: l.accountIds.join(' <-> '),
        strength: l.strength,
        signals: l.reasons.map((r) => r.type).join(', '),
        messages: l.messageIds.join(', '),
      }))
    );

    const harassmentLead = links.find(
      (l) =>
        l.accountIds.includes('acc-tg-4001') &&
        l.accountIds.includes('acc-tg-4002')
    );
    expect(harassmentLead).toBeDefined();
    expect(harassmentLead!.strength).toBe('strong');
    const signalTypes = harassmentLead!.reasons.map((r) => r.type);
    expect(signalTypes).toContain('shared_threat_theme');
    expect(signalTypes).toContain('fuzzy_wording');
    expect(signalTypes).toContain('timing_burst');

    // 6. Timing alone never establishes a connection (30s apart harmless chats)
    const timingOnlyLink = links.find(
      (l) =>
        l.accountIds.includes('acc-tg-3001') ||
        l.accountIds.includes('acc-tg-3002')
    );
    expect(timingOnlyLink).toBeUndefined();

    // 7. Attack Graph renders leads as non-proof with held text hidden behind confirmation
    const scenarioIncident: Incident = {
      id: 'case-scenario-1-graph',
      title: 'Scenario 1 Escalation',
      summary: 'Scenario 1 graph verification',
      status: 'open',
      accountIds: ['acc-tg-4001', 'acc-tg-4002'],
      messageIds: ['s1-a-5', 's1-b-1'],
      mediaIds: [],
      openedAt: '2027-01-01T10:22:00Z',
      updatedAt: '2027-01-01T10:24:00Z',
      userNote: '',
      isSimulated: false,
    };

    render(
      <AttackGraphScreen
        incident={scenarioIncident}
        accounts={SCENARIO_ACCOUNTS}
        messages={SCENARIO_MESSAGES.filter((m) =>
          ['s1-a-5', 's1-b-1'].includes(m.id)
        )}
        media={[]}
        accountLinks={links.filter((l) => l.id === harassmentLead!.id)}
        detectionResults={byId}
        releasedMessageIds={new Set()}
        onBackToCase={vi.fn()}
      />
    );

    const leadBtn = await screen.findByRole(
      'button',
      { name: /@acct_one and @acct_two.*Strong lead/i },
      { timeout: 3000 }
    );
    await user.click(leadBtn);

    const details = screen.getByLabelText('Selected lead details');
    expect(details).toHaveTextContent(/Leads only, not proof/i);
    expect(details).toHaveTextContent(/Shared threat theme/i);
    expect(details).toHaveTextContent(/Paraphrased wording matched/i);
    expect(details).not.toHaveTextContent("can't avoid me");
    expect(details).not.toHaveTextContent("can't hide from me");
  });

  it('validates checkpoints 8–10 (explicit import only, zero auto-save of ordinary chats, case isolation, and chain verification + tamper detection)', async () => {
    const user = userEvent.setup();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            configured: true,
            botUsername: 'vyra_test_bot',
            joinLink: 'https://t.me/vyra_test_bot?start=join-s1',
            allowedChatCount: 4,
            staticAllowlistCount: 0,
            joinedChatCount: 4,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            messages: [
              {
                updateId: 1,
                messageId: 1,
                chatId: 3001,
                senderName: 'Rhea',
                senderHandle: '@friend_rhea',
                claimedAt: '2027-01-01T10:00:00Z',
                text: 'Hey, thanks for sharing the lab notes yesterday! Are we meeting at the library before class?',
                sourceLabel: 'Live (test bot)',
              },
              {
                updateId: 2,
                messageId: 2,
                chatId: 3002,
                senderName: 'Dev',
                senderHandle: '@classmate_dev',
                claimedAt: '2027-01-01T10:00:30Z',
                text: 'Good morning, hope your presentation goes smoothly today.',
                sourceLabel: 'Live (test bot)',
              },
              {
                updateId: 3,
                messageId: 3,
                chatId: 4001,
                senderName: 'Account One',
                senderHandle: '@acct_one',
                claimedAt: '2027-01-01T10:22:00Z',
                text: "I know where you study. You can't avoid me.",
                sourceLabel: 'Live (test bot)',
              },
              {
                updateId: 4,
                messageId: 4,
                chatId: 4002,
                senderName: 'Account Two',
                senderHandle: '@acct_two',
                claimedAt: '2027-01-01T10:24:00Z',
                text: "I know your college. You can't hide from me.",
                sourceLabel: 'Live (test bot)',
              },
            ],
            latestUpdateId: 4,
            botUsername: 'vyra_test_bot',
            joinLink: 'https://t.me/vyra_test_bot?start=join-s1',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    try {
      render(<App requireAuthOverride />);
      await user.click(screen.getByRole('button', { name: 'Enter VYRA ↗' }));

      // Create encrypted vault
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

      // Connect Telegram -> Inbox receives friendly + timing-only + 2 escalating accounts
      await user.click(within(nav).getByRole('button', { name: /Inbox/i }));
      await user.click(
        screen.getByRole('button', { name: 'Live Telegram (test bot)' })
      );
      const tgPanel = screen.getByLabelText('Live Telegram test-bot relay');
      await user.type(
        within(tgPanel).getByLabelText('Local relay token'),
        'mem-tg-s1-token'
      );
      await user.click(within(tgPanel).getByRole('button', { name: 'Connect' }));
      await screen.findByRole('button', { name: /Account One/i }, { timeout: 5000 });

      // 8a. Nothing is saved to the vault automatically!
      const unlockedBefore = await unlockVault(TEST_PASSPHRASE);
      expect(await loadEncryptedChainEntries(unlockedBefore.key)).toHaveLength(0);

      // 7 & 8b. Open Possible connections (Leads only): only @acct_one <-> @acct_two appears
      await user.click(
        screen.getByRole('button', {
          name: /Possible connections \(Leads only\)/i,
        })
      );
      const leadsPanel = screen.getByRole('region', {
        name: 'Possible connections (Leads only)',
      });
      expect(leadsPanel).toHaveTextContent(/Leads only, not proof/i);
      expect(leadsPanel).not.toHaveTextContent(/@friend_rhea/i);
      expect(leadsPanel).not.toHaveTextContent(/@classmate_dev/i);

      const leadItem = within(leadsPanel)
        .getByText(/@acct_one.*@acct_two/i)
        .closest('li')!;
      await user.click(
        within(leadItem).getByRole('button', { name: 'Create new case' })
      );
      const confirmGroup = within(leadItem).getByRole('group', {
        name: 'Confirm creating new case from lead',
      });
      const titleInput = within(confirmGroup).getByLabelText('New case title');
      await user.clear(titleInput);
      await user.type(titleInput, 'Scenario 1 Case');
      await user.click(
        within(confirmGroup).getByRole('button', {
          name: 'Confirm create case',
        })
      );
      expect(
        await screen.findByText(
          /Created new case "Scenario 1 Case" with 2 messages\./i
        )
      ).toBeInTheDocument();

      // 9. Case isolation: Scenario 1 Case has ONLY the 2 explicitly imported messages
      await user.click(within(nav).getByRole('button', { name: /Case/i }));
      expect(
        await screen.findByRole(
          'heading',
          { level: 1, name: 'Scenario 1 Case' },
          { timeout: 5000 }
        )
      ).toBeInTheDocument();
      expect(screen.getByText(/2 saved messages/i)).toBeInTheDocument();
      expect(screen.queryByText(/@friend_rhea/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/@classmate_dev/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/@rohan_v92/i)).not.toBeInTheDocument();

      // Switch to demo case -> sees 10 demo messages and ZERO Scenario 1 messages
      await user.selectOptions(
        screen.getByLabelText(/Active case/i),
        DEMO_INCIDENTS[0]!.id
      );
      expect(screen.getByText(/10 saved messages/i)).toBeInTheDocument();
      expect(screen.queryByText(/@acct_one/i)).not.toBeInTheDocument();

      // 10. Evidence-chain verification passes on valid chain and fails on tamper
      const entries = await loadEncryptedChainEntries(unlockedBefore.key);
      expect(entries).toHaveLength(2);
      expect(entries.every((e) => e.payload.provenanceLevel === 'IMPORTED_EXPORT')).toBe(true);
      expect(entries.every((e) => e.payload.incidentId !== DEMO_INCIDENTS[0]!.id)).toBe(true);

      const validCheck = await verifyEvidenceChain(entries);
      expect(validCheck.valid).toBe(true);
      expect(validCheck.recordCount).toBe(2);

      // Tamper the first record in memory -> verification MUST fail at rec-0001
      const tampered = entries.map((e, idx) =>
        idx === 0
          ? { ...e, payload: { ...e.payload, text: 'Altered message text' } }
          : e
      );
      const tamperedCheck = await verifyEvidenceChain(tampered);
      expect(tamperedCheck.valid).toBe(false);
      expect(tamperedCheck.firstBrokenRecordId).toBe(entries[0]!.id);
    } finally {
      fetchSpy.mockRestore();
    }
  }, 25_000);
});
