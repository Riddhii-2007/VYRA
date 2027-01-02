import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { analyzeMessagesWithRules } from '../detection/rules';
import { AttackGraphScreen } from '../screens/AttackGraphScreen';
import { CaseScreen } from '../screens/CaseScreen';
import type { Account, Incident, MediaItem, Message } from '../types/domain';
import { computeAccountLinks } from './accountLinker';

const HELD_ONLY_NAME = 'secret-held-only-774.png';
const HELD_ONLY_PLACEHOLDER = 'Sensitive Held Placeholder A';
const MIXED_NAME = 'secret-mixed-shared-882.png';
const MIXED_PLACEHOLDER = 'Sensitive Mixed Placeholder B';
const OPEN_NAME = 'normal-study-notes-105.png';
const OPEN_PLACEHOLDER = 'Harmless Notes Placeholder';

function buildFixture() {
  const accounts: Account[] = [
    {
      id: 'acc-mm-a',
      handle: '@mm_sender_a',
      displayName: 'Sender Alpha',
      platform: 'Simulated messenger',
      contextNote: '',
      createdAt: '2027-01-02T10:00:00Z',
      isSimulated: true,
    },
    {
      id: 'acc-mm-b',
      handle: '@mm_sender_b',
      displayName: 'Sender Beta',
      platform: 'Simulated messenger',
      contextNote: '',
      createdAt: '2027-01-02T10:05:00Z',
      isSimulated: true,
    },
  ];

  const media: MediaItem[] = [
    {
      id: 'med-mm-held',
      fileName: HELD_ONLY_NAME,
      mimeType: 'image/png',
      sizeBytes: 1200,
      width: 200,
      height: 150,
      placeholderLabel: HELD_ONLY_PLACEHOLDER,
      description: 'Simulated placeholder only',
      createdAt: '2027-01-02T10:00:00Z',
      sha256: null,
      perceptualHash: null,
      manipulationResult: null,
      isSimulated: true,
    },
    {
      id: 'med-mm-mixed',
      fileName: MIXED_NAME,
      mimeType: 'image/png',
      sizeBytes: 1400,
      width: 200,
      height: 150,
      placeholderLabel: MIXED_PLACEHOLDER,
      description: 'Simulated placeholder only',
      createdAt: '2027-01-02T10:01:00Z',
      sha256: null,
      perceptualHash: null,
      manipulationResult: null,
      isSimulated: true,
    },
    {
      id: 'med-mm-open',
      fileName: OPEN_NAME,
      mimeType: 'image/png',
      sizeBytes: 1000,
      width: 200,
      height: 150,
      placeholderLabel: OPEN_PLACEHOLDER,
      description: 'Simulated placeholder only',
      createdAt: '2027-01-02T10:05:00Z',
      sha256: null,
      perceptualHash: null,
      manipulationResult: null,
      isSimulated: true,
    },
    {
      id: 'med-mm-blank',
      fileName: '   ',
      mimeType: 'image/png',
      sizeBytes: 800,
      width: 100,
      height: 100,
      placeholderLabel: 'Blank File Placeholder',
      description: 'Simulated placeholder only',
      createdAt: '2027-01-02T10:06:00Z',
      sha256: null,
      perceptualHash: null,
      manipulationResult: null,
      isSimulated: true,
    },
  ];

  const messages: Message[] = [
    {
      id: 'mm-held-1',
      accountId: 'acc-mm-a',
      threadId: 'thr-mm-a',
      direction: 'incoming',
      text: 'I will leak your private photo now.',
      language: 'en',
      claimedAt: '2027-01-02T10:00:00Z',
      importedAt: '2027-01-02T10:00:05Z',
      mediaIds: ['med-mm-held', 'med-mm-mixed'],
      replyToId: null,
      analysisStatus: 'not_analysed',
      triageAction: null,
      isSimulated: true,
    },
    {
      id: 'mm-open-1',
      accountId: 'acc-mm-b',
      threadId: 'thr-mm-b',
      direction: 'incoming',
      text: 'Here are the notes from class.',
      language: 'en',
      claimedAt: '2027-01-02T10:05:00Z',
      importedAt: '2027-01-02T10:05:05Z',
      mediaIds: ['med-mm-mixed', 'med-mm-open', 'med-mm-blank'],
      replyToId: null,
      analysisStatus: 'not_analysed',
      triageAction: null,
      isSimulated: true,
    },
  ];

  const incident: Incident = {
    id: 'case-mm-1',
    title: 'Held media masking test case',
    summary: '',
    status: 'open',
    accountIds: ['acc-mm-a', 'acc-mm-b'],
    messageIds: ['mm-held-1', 'mm-open-1'],
    mediaIds: media.map((m) => m.id),
    openedAt: '2027-01-02T10:00:00Z',
    updatedAt: '2027-01-02T10:06:00Z',
    userNote: '',
    isSimulated: true,
  };

  const detectionResults = new Map(
    analyzeMessagesWithRules(messages).map((r) => [r.messageId, r])
  );
  const links = computeAccountLinks(messages, media, detectionResults, new Set());

  return { accounts, media, messages, incident, detectionResults, links };
}

describe('Protected View held media filename masking (P-A1.2)', () => {
  it('masks held and mixed-reference media in AttackGraphScreen Selected node details and All saved items', async () => {
    const user = userEvent.setup();
    const { accounts, media, messages, incident, detectionResults, links } =
      buildFixture();

    const graph = render(
      <AttackGraphScreen
        incident={incident}
        accounts={accounts}
        messages={messages}
        media={media}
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

    // Never leaks held or mixed-reference filenames anywhere in DOM / attributes
    expect(graph.container.innerHTML).not.toContain(HELD_ONLY_NAME);
    expect(graph.container.innerHTML).not.toContain(HELD_ONLY_PLACEHOLDER);
    expect(graph.container.innerHTML).not.toContain(MIXED_NAME);
    expect(graph.container.innerHTML).not.toContain(MIXED_PLACEHOLDER);

    const savedPanel = screen.getByLabelText('Saved items in graph');
    const heldButtons = within(savedPanel).getAllByRole('button', {
      name: /Image: Held image \(Protected View\)/i,
    });
    expect(heldButtons).toHaveLength(2);
    expect(
      within(savedPanel).getByRole('button', {
        name: `Image: ${OPEN_NAME}`,
      })
    ).toBeInTheDocument();
    expect(
      within(savedPanel).getByRole('button', {
        name: 'Image: Unnamed image',
      })
    ).toBeInTheDocument();

    // Selecting a held media node shows masked Selected node details only
    await user.click(heldButtons[0]!);
    const details = screen.getByLabelText('Selected node details');
    expect(within(details).getByRole('heading')).toHaveTextContent(
      'Held image (Protected View)'
    );
    expect(details.innerHTML).not.toContain(HELD_ONLY_NAME);
    expect(details.innerHTML).not.toContain(MIXED_NAME);
    expect(details.textContent).toContain('filename hidden in Protected View');
  });

  it('masks held media in CaseScreen Attached media and hides AttachmentCard until released', async () => {
    const user = userEvent.setup();
    const { accounts, media, messages, incident, detectionResults, links } =
      buildFixture();

    const { container, rerender } = render(
      <CaseScreen
        incident={incident}
        accounts={accounts}
        messages={messages}
        media={media}
        accountLinks={links}
        detectionResults={detectionResults}
        releasedMessageIds={new Set()}
        onUpdateUserNote={() => {}}
        onRemoveMessage={() => {}}
        onGoToInbox={() => {}}
        onRestoreDemoCase={() => {}}
      />
    );

    // Before clicking any message: Attached media masks held + mixed, shows open + Unnamed image
    expect(container.innerHTML).not.toContain(HELD_ONLY_NAME);
    expect(container.innerHTML).not.toContain(HELD_ONLY_PLACEHOLDER);
    expect(container.innerHTML).not.toContain(MIXED_NAME);
    expect(container.innerHTML).not.toContain(MIXED_PLACEHOLDER);
    expect(container.textContent).toContain(OPEN_NAME);
    expect(container.textContent).toContain(OPEN_PLACEHOLDER);
    expect(container.textContent).toContain('Unnamed image');
    expect(
      screen.getAllByText('Held image (Protected View)').length
    ).toBeGreaterThanOrEqual(2);

    // Selecting the held message shows Protected View and does NOT render AttachmentCard
    const swimlanes = screen.getByLabelText('Account timeline swimlanes');
    const heldDotBtn = within(swimlanes).getByRole('button', {
      name: /Sender Alpha, .*Select to read/i,
    });
    await user.click(heldDotBtn);
    expect(heldDotBtn).toHaveAttribute('aria-pressed', 'true');
    expect(container.innerHTML).not.toContain(HELD_ONLY_NAME);
    expect(container.innerHTML).not.toContain(MIXED_NAME);
    expect(
      screen.queryByRole('region', { name: new RegExp(HELD_ONLY_NAME) })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: new RegExp(MIXED_NAME) })
    ).not.toBeInTheDocument();

    // After releasing the held message (Normal View), names and AttachmentCard return
    const releasedLinks = computeAccountLinks(
      messages,
      media,
      detectionResults,
      new Set(['mm-held-1'])
    );
    rerender(
      <CaseScreen
        incident={incident}
        accounts={accounts}
        messages={messages}
        media={media}
        accountLinks={releasedLinks}
        detectionResults={detectionResults}
        releasedMessageIds={new Set(['mm-held-1'])}
        onUpdateUserNote={() => {}}
        onRemoveMessage={() => {}}
        onGoToInbox={() => {}}
        onRestoreDemoCase={() => {}}
      />
    );
    expect(container.textContent).toContain(HELD_ONLY_NAME);
    expect(container.textContent).toContain(MIXED_NAME);
    expect(
      screen.getByRole('region', { name: `Picture attachment ${HELD_ONLY_NAME}` })
    ).toBeInTheDocument();
  });
});
