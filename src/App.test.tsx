import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { InboxScreen } from './screens/InboxScreen';
import { CaseScreen } from './screens/CaseScreen';
import { EvidenceScreen } from './screens/EvidenceScreen';
import {
  DEMO_ACCOUNTS,
  DEMO_EVIDENCE_RECORDS,
  DEMO_INCIDENTS,
  DEMO_MEDIA,
  DEMO_MESSAGES,
} from './data/demoData';

async function enterInbox(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /Enter VYRA/i }));
}

describe('VYRA locked intro and restyled screens', () => {
  beforeEach(() => {
    window.location.hash = '';
  });

  it('opens on the locked intro with Skip to inbox, theme switch, and 3D plane button', async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(
      screen.getByText('Concept preview. Message labels are simulated, not analysed.')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Enter VYRA ↗' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('switch', { name: 'Light mode' })
    ).toHaveAttribute('aria-checked', 'false');
    expect(
      screen.getByRole('button', { name: 'Switch to light mode' })
    ).toBeInTheDocument();

    // Toggling the switch in jsdom (no WAAPI / reduced motion fallback) flips theme cleanly
    await user.click(screen.getByRole('switch', { name: 'Light mode' }));
    expect(
      screen.getByRole('switch', { name: 'Light mode' })
    ).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement.classList.contains('light')).toBe(true);

    // Entering Inbox preserves shared light mode and exposes Intro tab + plane
    await enterInbox(user);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Inbox' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('switch', { name: 'Light mode' })
    ).toHaveAttribute('aria-checked', 'true');
    expect(
      screen.getByRole('button', { name: 'Switch to dark mode' })
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Intro' })).toBeInTheDocument();

    // Toggle back to dark so other tests start cleanly
    await user.click(screen.getByRole('switch', { name: 'Light mode' }));
    expect(document.documentElement.classList.contains('light')).toBe(false);
  });

  it('opens Inbox with one simulated label and single analysis note', async () => {
    const user = userEvent.setup();
    render(<App />);
    await enterInbox(user);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Inbox' })
    ).toBeInTheDocument();
    expect(screen.getAllByText('Simulated environment')).toHaveLength(1);
    expect(
      screen.getAllByText('Rule-based check active. Results are signals, not proof.')
    ).toHaveLength(1);
    expect(screen.queryByText('Not analysed')).not.toBeInTheDocument();
  });

  it('checks a pasted message immediately, shows Protected View, and releases with one tap', async () => {
    const user = userEvent.setup();
    render(<App />);
    await enterInbox(user);

    await user.click(screen.getByRole('button', { name: 'Check a new message' }));
    await user.type(
      screen.getByLabelText('Message text'),
      'We know where you live. Watch your back.'
    );
    await user.click(screen.getByRole('button', { name: 'Add and check' }));

    const protectedBox = await screen.findByRole('region', {
      name: 'Protected View',
    });
    expect(protectedBox).toHaveTextContent(/Rule-based/i);
    expect(protectedBox).toHaveTextContent(/Threat/i);
    expect(
      screen.queryByText('We know where you live. Watch your back.')
    ).not.toBeInTheDocument();

    // Release opens confirmation with Keep hidden focused by default
    await user.click(
      within(protectedBox).getByRole('button', { name: 'Release message' })
    );
    const keepHiddenBtn = within(protectedBox).getByRole('button', {
      name: 'Keep hidden',
    });
    expect(keepHiddenBtn).toHaveFocus();
    await user.click(keepHiddenBtn);
    expect(
      screen.queryByText('We know where you live. Watch your back.')
    ).not.toBeInTheDocument();

    // Confirm Show message reveals the text in the reader and shows Hide again
    const reader = screen.getByLabelText('Selected thread');
    await user.click(
      within(protectedBox).getByRole('button', { name: 'Release message' })
    );
    await user.click(
      within(protectedBox).getByRole('button', { name: 'Show message' })
    );
    expect(
      within(reader).getByText('We know where you live. Watch your back.')
    ).toBeInTheDocument();
    expect(within(reader).getByRole('button', { name: 'Hide again' })).toBeInTheDocument();
    expect(within(reader).getAllByText(/under 1 ms/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Detection timing \(Rule-based/i)).toBeInTheDocument();
  });

  it('hides held messages in Case and Evidence and supports floating Quick hide without altering header', async () => {
    const user = userEvent.setup();
    render(<App />);
    await enterInbox(user);

    const header = screen.getByRole('banner');
    expect(
      within(header).queryByRole('button', { name: 'Quick hide' })
    ).not.toBeInTheDocument();

    // Held demo message msg-015 is hidden in Case and Evidence until released
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    await user.click(within(nav).getByRole('button', { name: /Case/i }));
    expect(
      screen.queryByText(/We know where your morning bus stops/i)
    ).not.toBeInTheDocument();

    await user.click(within(nav).getByRole('button', { name: /Evidence/i }));
    expect(
      (await screen.findAllByText(/Held in Protected View/i, {}, { timeout: 5000 })).length
    ).toBeGreaterThan(0);

    // Floating Quick hide switches to neutral Notes screen and updates title
    await user.click(screen.getByRole('button', { name: 'Quick hide' }));
    expect(document.title).toBe('Notes');
    expect(
      screen.getByRole('heading', { level: 1, name: 'Notes' })
    ).toBeInTheDocument();
    expect(screen.queryByText('Evidence log')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Return' }));
    expect(document.title).toBe('VYRA');
    expect(
      screen.getByRole('heading', { level: 1, name: 'Evidence log' })
    ).toBeInTheDocument();
  });

  it('auto-locks after inactivity (and on wake/visibility), re-hides released and revealed items, and keeps typed text and unsaved notes', async () => {
    const user = userEvent.setup();
    let fakeNow = Date.now();
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);

    try {
      render(<App autoLockMs={180_000} />);
      await enterInbox(user);

      // Early warning comparison shows "Message N, time" instead of internal message IDs
      const comparisonSummary = screen.getByText(
        'Early warning comparison (Rule-based)'
      );
      await user.click(comparisonSummary);
      const readerCol = screen.getByLabelText('Selected thread');
      expect(
        within(readerCol).getAllByText(/Message 1, /i).length
      ).toBeGreaterThan(0);
      const comparisonPanel = comparisonSummary.closest('details')!;
      expect(comparisonPanel).not.toHaveTextContent(/msg-\d+/i);

      // Add a message with a threat and a phone number, release it, and reveal the phone
      await user.click(
        screen.getByRole('button', { name: 'Check a new message' })
      );
      await user.type(
        screen.getByLabelText('Message text'),
        'We know where you live. Call 987-654-3210.'
      );
      await user.click(screen.getByRole('button', { name: 'Add and check' }));

      const protectedBox = await screen.findByRole('region', {
        name: 'Protected View',
      });
      await user.click(
        within(protectedBox).getByRole('button', { name: 'Release message' })
      );
      await user.click(
        within(protectedBox).getByRole('button', { name: 'Show message' })
      );
      const revealBtn = screen.getByRole('button', {
        name: /Reveal Phone number for 10 seconds/i,
      });
      await user.click(revealBtn);
      expect(screen.getByText('987-654-3210')).toBeInTheDocument();

      // Leave an unsaved draft typed in the Inbox message checker
      await user.click(
        screen.getByRole('button', { name: 'Check a new message' })
      );
      await user.type(
        screen.getByLabelText('Message text'),
        'Unsaved draft message'
      );

      // Simulate laptop sleep / background tab returning after 4 minutes
      fakeNow += 240_000;
      document.dispatchEvent(new Event('visibilitychange'));

      const notice = await screen.findByRole('status');
      expect(notice).toHaveTextContent(/Locked after inactivity/i);
      expect(notice.style.bottom).toContain('108px');

      // Released message is re-hidden and revealed phone number is gone
      expect(
        screen.getByRole('region', { name: 'Protected View' })
      ).toBeInTheDocument();
      expect(screen.queryByText('987-654-3210')).not.toBeInTheDocument();

      // Typed draft message survived auto-lock intact
      expect(screen.getByLabelText('Message text')).toHaveValue(
        'Unsaved draft message'
      );
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('keeps an unsaved private note in Case across auto-lock', async () => {
    const user = userEvent.setup();
    let fakeNow = Date.now();
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);

    try {
      render(<App autoLockMs={180_000} />);
      await enterInbox(user);

      // Release held msg-015 so auto-lock has sensitive state to clear
      await user.click(screen.getByRole('button', { name: /rohan/i }));
      const protectedBoxes = await screen.findAllByRole('region', {
        name: 'Protected View',
      });
      await user.click(
        within(protectedBoxes[0]!).getByRole('button', {
          name: 'Release message',
        })
      );
      await user.click(
        within(protectedBoxes[0]!).getByRole('button', {
          name: 'Show message',
        })
      );

      // Go to Case and type an unsaved private note
      const nav = screen.getByRole('navigation', { name: 'Primary' });
      await user.click(within(nav).getByRole('button', { name: /Case/i }));
      const noteInput = screen.getByLabelText('Your private note');
      await user.clear(noteInput);
      await user.type(noteInput, 'Unsaved personal reminder');

      fakeNow += 240_000;
      document.dispatchEvent(new Event('visibilitychange'));

      expect(await screen.findByRole('status')).toHaveTextContent(
        /Locked after inactivity/i
      );
      expect(screen.getByLabelText('Your private note')).toHaveValue(
        'Unsaved personal reminder'
      );
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('filters threads and supports clearing the empty state', async () => {
    const user = userEvent.setup();
    render(<App />);
    await enterInbox(user);

    const searchInput = screen.getByLabelText('Search accounts or messages');
    await user.type(searchInput, 'zzznomatch');
    expect(screen.getByText('No matching threads')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Show all threads' }));
    expect(screen.getByText('6 threads')).toBeInTheDocument();
  });

  it('preserves selected thread and filters across navigation and mobile back button', async () => {
    const user = userEvent.setup();
    render(<App />);
    await enterInbox(user);

    await user.selectOptions(screen.getByLabelText('Language'), 'hi');
    const libBtn = screen.getByRole('button', { name: /College Library/i });
    await user.click(libBtn);
    expect(
      screen.getByRole('heading', { level: 3, name: 'College Library' })
    ).toBeInTheDocument();

    const split = screen
      .getByRole('list', { name: 'Message threads' })
      .closest('.inbox-split');
    expect(split).toHaveAttribute('data-mobile-view', 'reader');

    const nav = screen.getByRole('navigation', { name: 'Primary' });
    await user.click(within(nav).getByRole('button', { name: /Case/i }));
    await user.click(within(nav).getByRole('button', { name: /Inbox/i }));

    expect(screen.getByLabelText('Language')).toHaveValue('hi');
    expect(
      screen.getByRole('heading', { level: 3, name: 'College Library' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('list', { name: 'Message threads' }).closest('.inbox-split')
    ).toHaveAttribute('data-mobile-view', 'reader');

    await user.click(screen.getByRole('button', { name: 'Back to threads' }));
    expect(
      screen.getByRole('list', { name: 'Message threads' }).closest('.inbox-split')
    ).toHaveAttribute('data-mobile-view', 'list');
    expect(
      screen.getByRole('button', { name: /College Library/i })
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('saves a message to the case and reverses it with Undo', async () => {
    const user = userEvent.setup();
    render(<App />);
    await enterInbox(user);

    const nav = screen.getByRole('navigation', { name: 'Primary' });
    const caseTab = within(nav).getByRole('button', { name: /Case/i });
    expect(caseTab).toHaveTextContent('10');

    await user.click(screen.getByRole('button', { name: /College Library/i }));
    await user.click(screen.getByRole('button', { name: 'Save to case' }));
    expect(caseTab).toHaveTextContent('11');

    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Saved message to case.');
    await user.click(within(status).getByRole('button', { name: 'Undo' }));
    expect(caseTab).toHaveTextContent('10');
  });

  it('navigates to Case and Evidence with plain provenance labels and no stage jargon', async () => {
    const user = userEvent.setup();
    render(<App />);
    await enterInbox(user);

    const nav = screen.getByRole('navigation', { name: 'Primary' });
    await user.click(within(nav).getByRole('button', { name: /Case/i }));
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: DEMO_INCIDENTS[0]!.title,
      })
    ).toBeInTheDocument();
    expect(screen.getAllByText('Simulated environment')).toHaveLength(1);
    const linksSection = screen.getByLabelText('What connects them');
    expect(linksSection).toHaveTextContent(
      /What connects them \(Leads only\)/i
    );
    expect(linksSection).toHaveTextContent(/Leads only, not proof/i);
    // Hidden shared-phrase quote can be revealed after confirmation
    const showQuoteButtons = within(linksSection).getAllByRole('button', {
      name: 'Show quote',
    });
    await user.click(showQuoteButtons[0]!);
    const keepHiddenBtn = within(linksSection).getByRole('button', {
      name: 'Keep hidden',
    });
    expect(keepHiddenBtn).toHaveFocus();
    await user.click(
      within(linksSection).getByRole('button', { name: 'Show message' })
    );
    expect(linksSection).toHaveTextContent(/Matched phrase:/i);
    expect(
      within(linksSection).getByRole('button', { name: 'Hide quote' })
    ).toBeInTheDocument();

    // Open #graph (Stage 8 Attack Graph) — falls back cleanly to List view without WebGL in jsdom
    await user.click(
      within(linksSection).getByRole('button', { name: 'Open attack graph' })
    );
    expect(
      await screen.findByRole(
        'heading',
        { level: 1, name: 'Attack graph' },
        { timeout: 5000 }
      )
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Graph legend')).toHaveTextContent(
      /Sent \/ attached \(structural\)/i
    );
    expect(screen.getByLabelText('Graph legend')).toHaveTextContent(
      /Held message \(Protected View\)/i
    );
    expect(screen.getByLabelText('Graph legend')).toHaveTextContent(
      /Strong lead \(solid tube\)/i
    );
    expect(
      await screen.findByText(/3D view is unavailable/i)
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Leads list')).toHaveTextContent(
      /Leads only, not proof/i
    );
    expect(
      await within(screen.getByLabelText('Leads list')).findByText(
        /Simulated/i,
        {},
        { timeout: 3000 }
      )
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to case' }));
    expect(screen.getByText(/10 saved messages/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Focus on burst' }));
    expect(
      screen.getByText(/Showing .*\(6 messages in 13m across 3 accounts\)/i)
    ).toBeInTheDocument();

    const reader = screen.getByRole('article', { name: 'Selected saved message' });
    const initialPos = within(reader).getByText(/Message \d+ of 10/).textContent;
    await user.click(within(reader).getByRole('button', { name: 'Next' }));
    const nextPos = within(reader).getByText(/Message \d+ of 10/).textContent;
    expect(nextPos).not.toBe(initialPos);

    await user.click(within(reader).getByRole('button', { name: 'Remove from case' }));
    const undoBar = screen.getByRole('status');
    await user.click(within(undoBar).getByRole('button', { name: 'Undo' }));
    expect(within(reader).getByText(/Message \d+ of 10/)).toBeInTheDocument();

    await user.click(within(nav).getByRole('button', { name: /Evidence/i }));
    expect(
      screen.getByRole('heading', { level: 1, name: 'Evidence log' })
    ).toBeInTheDocument();
    expect(screen.getAllByText('Simulated environment')).toHaveLength(1);
    expect(screen.queryByText(/Stage 2/i)).not.toBeInTheDocument();

    // Desktop table button and mobile list button both open the drawer cleanly
    const evButtons = screen.getAllByRole('button', { name: /ev-msg-001/i });
    await user.click(evButtons[0]!);
    const drawer = screen.getByLabelText('Details for ev-msg-001');
    expect(within(drawer).getByText('Record ev-msg-001')).toBeInTheDocument();
    expect(within(drawer).getByText('Not hashed yet')).toBeInTheDocument();
    expect(within(drawer).getByText('Not linked yet')).toBeInTheDocument();

    // Option B: open separate verifier page from inside Evidence (no server public key field)
    await user.click(screen.getByRole('button', { name: 'Open verifier' }));
    expect(
      await screen.findByRole(
        'heading',
        { level: 1, name: 'Verify evidence pack' },
        { timeout: 5000 }
      )
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(/Expected signer fingerprint/i)
    ).toBeInTheDocument();
    expect(
      screen.queryByLabelText(/Server public key/i)
    ).not.toBeInTheDocument();
  });

  it('opens #complaint from Case, keeps handles by default, preserves edits in memory, previews masked copy, and scrubs on auto-lock / Quick hide', async () => {
    const user = userEvent.setup();
    let fakeNow = Date.now();
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);
    localStorage.clear();
    sessionStorage.clear();

    try {
      render(<App autoLockMs={180_000} />);
      await enterInbox(user);

      const nav = screen.getByRole('navigation', { name: 'Primary' });
      await user.click(within(nav).getByRole('button', { name: /Case/i }));
      await user.click(
        screen.getByRole('button', { name: 'Open complaint helper' })
      );

      expect(
        await screen.findByRole(
          'heading',
          { level: 1, name: 'Complaint helper' },
          { timeout: 5000 }
        )
      ).toBeInTheDocument();
      const whatNow = screen.getByLabelText('What now?');
      expect(whatNow).toHaveTextContent('1930');
      expect(whatNow).toHaveTextContent('112');
      expect(whatNow).toHaveTextContent('cybercrime.gov.in');
      expect(screen.queryByText(/two[- ]hour|2[- ]hour/i)).not.toBeInTheDocument();

      // Point 2: real handles included by default; hide toggle replaces with Account A
      const platformBox = screen.getByLabelText('Platform complaint draft');
      expect((platformBox as HTMLTextAreaElement).value).toContain('@rohan_v92');
      await user.click(screen.getByLabelText(/Hide sender handles/i));
      expect((platformBox as HTMLTextAreaElement).value).not.toContain(
        '@rohan_v92'
      );
      expect((platformBox as HTMLTextAreaElement).value).toContain('Account A');

      // Point 5: draft edit persists across screen navigation and is never stored unencrypted
      await user.clear(platformBox);
      await user.type(
        platformBox,
        'My edit before nav. Call 987-654-3210.'
      );
      await user.click(within(nav).getByRole('button', { name: /Inbox/i }));
      await user.click(within(nav).getByRole('button', { name: /Case/i }));
      await user.click(
        screen.getByRole('button', { name: 'Open complaint helper' })
      );
      expect(
        (screen.getByLabelText('Platform complaint draft') as HTMLTextAreaElement)
          .value
      ).toBe('My edit before nav. Call 987-654-3210.');
      expect(localStorage.length).toBe(0);
      expect(sessionStorage.length).toBe(0);

      // Point 6: copying warns and previews masked text before user pastes elsewhere
      await user.click(
        screen.getByRole('button', { name: 'Copy platform draft' })
      );
      const preview = screen.getByRole('region', {
        name: 'Masked copy preview',
      });
      expect(
        within(preview).getByLabelText('Masked copy text')
      ).toHaveValue('My edit before nav. Call [phone hidden].');
      await user.click(within(preview).getByRole('button', { name: 'Cancel' }));

      // Point 4: turn on both include options, include held text, edit, then auto-lock
      await user.click(
        screen.getByLabelText(/Include unmasked private details/i)
      );
      await user.click(
        screen.getByLabelText(/Include held message text from Protected View/i)
      );
      const confirmGroup = screen.getByRole('group', {
        name: 'Confirm including held messages',
      });
      await user.click(
        within(confirmGroup).getByRole('button', { name: 'Show message' })
      );
      const updatedBox = screen.getByLabelText('Platform complaint draft');
      expect((updatedBox as HTMLTextAreaElement).value).toContain(
        'We know where your morning bus stops.'
      );
      await user.type(
        updatedBox,
        '\nMy own contact: 912-345-6789. Saved IFSC: ABCD0123456.'
      );

      // Trigger auto-lock via visibilitychange
      fakeNow += 240_000;
      document.dispatchEvent(new Event('visibilitychange'));

      await screen.findByRole('status');
      expect(
        screen.getByLabelText(/Include unmasked private details/i)
      ).not.toBeChecked();
      expect(
        screen.getByLabelText(/Include held message text from Protected View/i)
      ).not.toBeChecked();

      const scrubbedVal = (
        screen.getByLabelText('Platform complaint draft') as HTMLTextAreaElement
      ).value;
      // User-typed contact number stays; held text and saved-message IFSC are scrubbed
      expect(scrubbedVal).toContain('My own contact: 912-345-6789.');
      expect(scrubbedVal).not.toContain(
        'We know where your morning bus stops.'
      );
      expect(scrubbedVal).not.toContain('ABCD0123456');
      expect(scrubbedVal).toContain('[bank detail hidden]');

      // Also verify Quick hide turns both options off and scrubs saved-message details only
      await user.click(
        screen.getByLabelText(/Include unmasked private details/i)
      );
      await user.type(
        screen.getByLabelText('Platform complaint draft'),
        '\nQuick hide saved PAN: ABCDE1234F. Own callback: 912-345-6789.'
      );
      await user.click(screen.getByRole('button', { name: 'Quick hide' }));
      await user.click(screen.getByRole('button', { name: 'Return' }));
      expect(
        screen.getByLabelText(/Include unmasked private details/i)
      ).not.toBeChecked();
      const afterQuickHide = (
        screen.getByLabelText('Platform complaint draft') as HTMLTextAreaElement
      ).value;
      expect(afterQuickHide).not.toContain('ABCDE1234F');
      expect(afterQuickHide).toContain('912-345-6789');
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('opens #ai-review from Case, clears consent when preview changes, renders AI interpretation with checked quote, and keeps token out of storage', async () => {
    const user = userEvent.setup();
    localStorage.clear();
    sessionStorage.clear();

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          claims: [
            {
              messageId: 'msg-003',
              claim: 'Opens with an unsolicited remark about appearance.',
              quote: 'Saw ur comment on the fest post.',
            },
            {
              messageId: 'msg-003',
              claim: 'Too short quote should be dropped.',
              quote: 'Saw ur',
            },
          ],
          model: 'mock/zdr-model',
          zdrEnforced: true,
          dataCollectionDenied: true,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    try {
      render(<App />);
      await enterInbox(user);

      const nav = screen.getByRole('navigation', { name: 'Primary' });
      await user.click(within(nav).getByRole('button', { name: /Case/i }));
      await user.click(
        screen.getByRole('button', { name: 'Review case with AI (optional)' })
      );

      expect(
        await screen.findByRole(
          'heading',
          { level: 1, name: 'Optional AI case review' },
          { timeout: 5000 }
        )
      ).toBeInTheDocument();
      expect(
        screen.getByText(/may miss names, especially nicknames and Hindi or Telugu spellings/i)
      ).toBeInTheDocument();

      // Preview never contains raw handle or held message text by default
      const previewBox = screen.getByLabelText(
        'Exact redacted text that will be sent'
      ) as HTMLTextAreaElement;
      expect(previewBox.value).not.toContain('@rohan_v92');
      expect(previewBox.value).not.toContain(
        'We know where your morning bus stops.'
      );

      // Paste local token (memory only), check consent, then edit extra words -> consent MUST clear
      const tokenInput = screen.getByLabelText('Local service token');
      await user.type(tokenInput, 'mem-token-999');
      const consentBox = screen.getByLabelText(
        /I have checked this exact preview and consent/i
      );
      await user.click(consentBox);
      expect(consentBox).toBeChecked();

      const extraWordsInput = screen.getByLabelText(
        'Extra words or names to hide (comma-separated)'
      );
      await user.type(extraWordsInput, 'fest');
      // Consent cleared automatically when preview updated
      expect(consentBox).not.toBeChecked();
      expect(previewBox.value).toContain('[redacted]');
      expect(
        screen.getByRole('button', { name: 'Send for AI review' })
      ).toBeDisabled();

      // Clear extra word so original verbatim quote exists, re-check consent, and send
      await user.clear(extraWordsInput);
      expect(consentBox).not.toBeChecked();
      await user.click(consentBox);
      await user.click(
        screen.getByRole('button', { name: 'Send for AI review' })
      );

      const results = await screen.findByLabelText('AI review results');
      expect(results).toHaveTextContent('AI interpretation');
      expect(results).toHaveTextContent('Saw ur comment on the fest post.');
      expect(results).toHaveTextContent(
        /does not prove the interpretation is right/i
      );
      expect(results).toHaveTextContent(/Dropped 1/i);

      // Token and preview never written to browser storage
      expect(localStorage.length).toBe(0);
      expect(sessionStorage.length).toBe(0);

      // User can reject any claim
      await user.click(
        within(results).getByRole('button', { name: 'Reject claim' })
      );
      expect(results).toHaveTextContent(/Rejected by you: 1/i);
      expect(
        within(results).queryByText('Opens with an unsolicited remark about appearance.')
      ).not.toBeInTheDocument();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('blocks case changes while checking vault status or while an existing vault is locked', async () => {
    const user = userEvent.setup();

    const { unmount } = render(
      <App initialVaultState={{ ready: false, exists: false }} />
    );
    await enterInbox(user);
    await user.click(screen.getByRole('button', { name: /College Library/i }));
    await user.click(screen.getByRole('button', { name: 'Save to case' }));
    expect(screen.getByRole('status')).toHaveTextContent(
      /Checking local vault status/i
    );
    unmount();

    render(<App initialVaultState={{ ready: true, exists: true }} />);
    await enterInbox(user);
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    const caseTab = within(nav).getByRole('button', { name: /Case/i });
    expect(caseTab).toHaveTextContent('10');

    await user.click(screen.getByRole('button', { name: /College Library/i }));
    await user.click(screen.getByRole('button', { name: 'Save to case' }));
    expect(caseTab).toHaveTextContent('10');
    expect(screen.getByRole('status')).toHaveTextContent(
      /Vault is locked\. Unlock your vault in Evidence before making changes\./i
    );
  });

  it('renders loading and error states distinctly on each screen', async () => {
    const user = userEvent.setup();
    const retry = vi.fn();

    const { rerender } = render(
      <InboxScreen
        accounts={DEMO_ACCOUNTS}
        messages={DEMO_MESSAGES}
        media={DEMO_MEDIA}
        savedMessageIds={[]}
        loadState="loading"
        onToggleSaveMessage={vi.fn()}
      />
    );
    expect(
      screen.getByText('Loading local messages from this device.')
    ).toBeInTheDocument();

    rerender(
      <InboxScreen
        accounts={DEMO_ACCOUNTS}
        messages={DEMO_MESSAGES}
        media={DEMO_MEDIA}
        savedMessageIds={[]}
        loadState="error"
        onRetry={retry}
        onToggleSaveMessage={vi.fn()}
      />
    );
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);

    rerender(
      <CaseScreen
        incident={DEMO_INCIDENTS[0]!}
        accounts={DEMO_ACCOUNTS}
        messages={DEMO_MESSAGES}
        media={DEMO_MEDIA}
        loadState="error"
        onRemoveMessage={vi.fn()}
        onUpdateUserNote={vi.fn()}
        onGoToInbox={vi.fn()}
        onRestoreDemoCase={vi.fn()}
      />
    );
    expect(screen.getByText('Could not load this case')).toBeInTheDocument();

    rerender(
      <EvidenceScreen
        records={DEMO_EVIDENCE_RECORDS}
        accounts={DEMO_ACCOUNTS}
        messages={DEMO_MESSAGES}
        media={DEMO_MEDIA}
        loadState="loading"
      />
    );
    expect(
      screen.getByText('Reading evidence record metadata.')
    ).toBeInTheDocument();
  });

  it('supports direct hash navigation to lazy-loaded secondary screens', async () => {
    const publicHashes = [
      { hash: '#verify', heading: 'Verify evidence pack' },
      { hash: '#complaint', heading: 'Complaint helper' },
      { hash: '#graph', heading: 'Attack graph' },
      { hash: '#demo', heading: 'Demo walkthrough' },
    ] as const;

    for (const { hash, heading } of publicHashes) {
      window.location.hash = hash;
      const { unmount } = render(<App requireAuthOverride />);
      expect(
        await screen.findByRole(
          'heading',
          { level: 1, name: heading },
          { timeout: 5000 }
        )
      ).toBeInTheDocument();
      unmount();
    }

    // #ai-review requires authentication when Firebase auth is configured
    window.location.hash = '#ai-review';
    const unauthMount = render(<App requireAuthOverride />);
    expect(
      screen.queryByRole('heading', {
        level: 1,
        name: 'Optional AI case review',
      })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Enter VYRA ↗' })
    ).toBeInTheDocument();
    unauthMount.unmount();

    // #ai-review opens directly when auth is not required / user is authenticated
    window.location.hash = '#ai-review';
    const authMount = render(<App requireAuthOverride={false} />);
    expect(
      await screen.findByRole(
        'heading',
        { level: 1, name: 'Optional AI case review' },
        { timeout: 5000 }
      )
    ).toBeInTheDocument();
    authMount.unmount();
  });
});
