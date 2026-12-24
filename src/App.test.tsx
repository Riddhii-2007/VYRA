import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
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

describe('VYRA Stage 1 screens', () => {
  it('opens directly on Inbox with one simulated label and single analysis note', () => {
    render(<App />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Inbox' })
    ).toBeInTheDocument();
    expect(screen.getAllByText('Simulated environment')).toHaveLength(1);
    expect(
      screen.getAllByText('Messages have not been analysed yet.')
    ).toHaveLength(1);
    expect(screen.queryByText('Not analysed')).not.toBeInTheDocument();
    expect(screen.queryByText('Simulated mock messenger')).not.toBeInTheDocument();
  });

  it('filters threads and supports clearing the empty state', async () => {
    const user = userEvent.setup();
    render(<App />);

    const searchInput = screen.getByLabelText('Search accounts or messages');
    await user.type(searchInput, 'zzznomatch');
    expect(screen.getByText('No matching threads')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Show all threads' }));
    expect(screen.getByText('6 threads')).toBeInTheDocument();
  });

  it('preserves selected thread and filters across navigation and mobile back button', async () => {
    const user = userEvent.setup();
    render(<App />);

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

    // Switch to Case and back to Inbox: selection, filter, and mobile view survive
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

    // Returning to thread list on mobile keeps selection and filter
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

  it('navigates to Case and Evidence and opens empty hash details', async () => {
    const user = userEvent.setup();
    render(<App />);

    const nav = screen.getByRole('navigation', { name: 'Primary' });
    await user.click(within(nav).getByRole('button', { name: /Case/i }));
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: DEMO_INCIDENTS[0]!.title,
      })
    ).toBeInTheDocument();
    expect(screen.getAllByText('Simulated environment')).toHaveLength(1);
    expect(screen.queryByText(/What connects them/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Stage 3/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Stage 4/i)).not.toBeInTheDocument();

    // Summary strip is computed from saved data (10 messages, 3 accounts, 1 close burst)
    expect(screen.getByText(/10 saved messages/i)).toBeInTheDocument();
    expect(screen.getByText(/1 close burst/i)).toBeInTheDocument();

    // Switch between Full span and Focus on burst views
    await user.click(screen.getByRole('button', { name: 'Focus on burst' }));
    expect(
      screen.getByText(/Showing .*\(6 messages in 13m across 3 accounts\)/i)
    ).toBeInTheDocument();

    // Previous/Next steppers update the selected message reader
    const reader = screen.getByRole('article', { name: 'Selected saved message' });
    const initialPos = within(reader).getByText(/Message \d+ of 10/).textContent;
    await user.click(within(reader).getByRole('button', { name: 'Next' }));
    const nextPos = within(reader).getByText(/Message \d+ of 10/).textContent;
    expect(nextPos).not.toBe(initialPos);

    // Removing the selected message triggers Undo and restores it
    await user.click(within(reader).getByRole('button', { name: 'Remove from case' }));
    const undoBar = screen.getByRole('status');
    await user.click(within(undoBar).getByRole('button', { name: 'Undo' }));
    expect(within(reader).getByText(/Message \d+ of 10/)).toBeInTheDocument();

    await user.click(within(nav).getByRole('button', { name: /Evidence/i }));
    expect(
      screen.getByRole('heading', { level: 1, name: 'Evidence log' })
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'ev-msg-001' }));
    expect(screen.getByText('Record ev-msg-001')).toBeInTheDocument();
    expect(screen.getAllByText('Empty until Stage 2').length).toBeGreaterThanOrEqual(
      2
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
      screen.getByText('Reading evidence record metadata...')
    ).toBeInTheDocument();
  });
});
