import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { analyzeMessagesWithRules } from '../detection/rules';
import { AttackGraphScreen } from '../screens/AttackGraphScreen';
import { CaseScreen } from '../screens/CaseScreen';
import { InboxScreen } from '../screens/InboxScreen';
import type { Account, Incident, Message } from '../types/domain';
import { computeAccountLinks } from './accountLinker';

const SECRET_HELD_FILENAME = 'victim-private-held-photo-991.jpg';
const NORMAL_FILENAME = 'regular-sender-file-220.jpg';

function buildFixture() {
  const accounts: Account[] = [
    {
      id: 'acc-pv-a',
      handle: '@pv_sender_a',
      displayName: 'Sender A',
      platform: 'Live (test bot)',
      contextNote: '',
      createdAt: '2027-01-02T12:00:00Z',
      isSimulated: false,
      sourceLabel: 'Live (test bot)',
      provenanceLevel: 'IMPORTED_EXPORT',
    },
    {
      id: 'acc-pv-b',
      handle: '@pv_sender_b',
      displayName: 'Sender B',
      platform: 'Live (test bot)',
      contextNote: '',
      createdAt: '2027-01-02T12:05:00Z',
      isSimulated: false,
      sourceLabel: 'Live (test bot)',
      provenanceLevel: 'IMPORTED_EXPORT',
    },
  ];

  const messages: Message[] = [
    {
      id: 'pv-m1',
      accountId: 'acc-pv-a',
      threadId: 'thr-tg-pv-a',
      direction: 'incoming',
      text: 'I will leak your private photo now.',
      language: 'en',
      claimedAt: '2027-01-02T12:00:00Z',
      importedAt: '2027-01-02T12:00:05Z',
      mediaIds: ['media-pv-a'],
      replyToId: null,
      analysisStatus: 'not_analysed',
      triageAction: null,
      isSimulated: false,
      sourceLabel: 'Live (test bot)',
      provenanceLevel: 'IMPORTED_EXPORT',
    },
    {
      id: 'pv-m2',
      accountId: 'acc-pv-b',
      threadId: 'thr-tg-pv-b',
      direction: 'incoming',
      text: 'Hello, check this file.',
      language: 'en',
      claimedAt: '2027-01-02T12:05:00Z',
      importedAt: '2027-01-02T12:05:05Z',
      mediaIds: ['media-pv-b'],
      replyToId: null,
      analysisStatus: 'not_analysed',
      triageAction: null,
      isSimulated: false,
      sourceLabel: 'Live (test bot)',
      provenanceLevel: 'IMPORTED_EXPORT',
    },
  ];

  const incident: Incident = {
    id: 'case-pv-1',
    title: 'Protected View masking test case',
    summary: '',
    status: 'open',
    accountIds: ['acc-pv-a', 'acc-pv-b'],
    messageIds: ['pv-m1', 'pv-m2'],
    mediaIds: [],
    openedAt: '2027-01-02T12:00:00Z',
    updatedAt: '2027-01-02T12:05:00Z',
    userNote: '',
    isSimulated: false,
  };

  const detectionResults = new Map(
    analyzeMessagesWithRules(messages).map((r) => [r.messageId, r])
  );
  const links = computeAccountLinks(
    messages,
    [],
    detectionResults,
    new Set(),
    {
      realImageHashes: [
        {
          mediaId: 'media-pv-a',
          fileName: SECRET_HELD_FILENAME,
          dHash: '0123456789abcdef',
        },
        {
          mediaId: 'media-pv-b',
          fileName: NORMAL_FILENAME,
          dHash: '0123456789abcdee',
        },
      ],
    }
  );

  return { accounts, messages, incident, detectionResults, links };
}

describe('Protected View image filename masking across screens (P-A1.1)', () => {
  it('does not leak a held message filename anywhere in InboxScreen, CaseScreen, or AttackGraphScreen HTML, labels, or aria attributes', async () => {
    const user = userEvent.setup();
    const { accounts, messages, incident, detectionResults, links } =
      buildFixture();

    // 1. InboxScreen leads panel
    const inbox = render(
      <InboxScreen
        accounts={accounts}
        messages={messages}
        media={[]}
        savedMessageIds={incident.messageIds}
        onToggleSaveMessage={() => {}}
        detectionResults={detectionResults}
        releasedMessageIds={new Set()}
        possibleConnections={{
          leads: links,
          activeCaseTitle: incident.title,
          onAddLeadToActiveCase: () => {},
          onCreateCaseFromLead: () => {},
          onDismissLead: () => {},
        }}
      />
    );
    await user.click(
      screen.getByRole('button', { name: /Possible connections \(Leads only\)/i })
    );
    expect(inbox.container.innerHTML).not.toContain(SECRET_HELD_FILENAME);
    expect(inbox.container.textContent).toContain(NORMAL_FILENAME);
    expect(inbox.container.textContent).toContain('Held image (Protected View)');
    expect(
      screen.queryByRole('button', { name: 'Show quote' })
    ).not.toBeInTheDocument();
    inbox.unmount();

    // 2. CaseScreen linked-accounts section
    const caseView = render(
      <CaseScreen
        incident={incident}
        accounts={accounts}
        messages={messages}
        media={[]}
        accountLinks={links}
        detectionResults={detectionResults}
        releasedMessageIds={new Set()}
        onUpdateUserNote={() => {}}
        onRemoveMessage={() => {}}
        onGoToInbox={() => {}}
        onRestoreDemoCase={() => {}}
      />
    );
    expect(caseView.container.innerHTML).not.toContain(SECRET_HELD_FILENAME);
    expect(caseView.container.textContent).toContain(NORMAL_FILENAME);
    expect(caseView.container.textContent).toContain(
      'Held image (Protected View)'
    );
    expect(
      screen.queryByRole('button', { name: 'Show quote' })
    ).not.toBeInTheDocument();
    caseView.unmount();

    // 3. AttackGraphScreen lead detail panel (List view to avoid jsdom WebGL)
    const graph = render(
      <AttackGraphScreen
        incident={incident}
        accounts={accounts}
        messages={messages}
        media={[]}
        accountLinks={links}
        detectionResults={detectionResults}
        releasedMessageIds={new Set()}
        onBackToCase={() => {}}
      />
    );
    const listBtn = screen.queryByRole('button', { name: /List view/i });
    if (listBtn) {
      await user.click(listBtn);
    }
    const leadsList = screen.getByLabelText('Leads list');
    await user.click(
      await within(leadsList).findByRole('button', {}, { timeout: 5000 })
    );
    expect(graph.container.innerHTML).not.toContain(SECRET_HELD_FILENAME);
    expect(graph.container.textContent).toContain(NORMAL_FILENAME);
    expect(graph.container.textContent).toContain('Held image (Protected View)');
    expect(
      screen.queryByRole('button', { name: 'Show quote' })
    ).not.toBeInTheDocument();
    graph.unmount();
  });
});
