import 'fake-indexeddb/auto';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App';
import {
  initializeVault,
  loadEncryptedChainEntries,
  resetLocalVault,
} from '../storage/evidenceDb';

describe('Stage 11 5-step demo walkthrough and no-sign-in access', () => {
  beforeEach(async () => {
    window.location.hash = '';
    await resetLocalVault();
  });

  it('opens #demo and every screen it uses without sign-in even when Firebase auth is configured', async () => {
    const user = userEvent.setup();
    window.location.hash = '#demo';
    // Simulate Firebase configured with no user signed in (requireAuthOverride=true).
    render(<App requireAuthOverride />);

    expect(
      await screen.findByRole(
        'heading',
        { level: 1, name: 'Demo walkthrough' },
        { timeout: 5000 }
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: /sign in/i })
    ).not.toBeInTheDocument();

    const nav = screen.getByRole('navigation', { name: 'Primary' });

    // Every screen used by the walkthrough opens directly with no sign-in wall
    await user.click(screen.getByRole('button', { name: 'Open Inbox' }));
    expect(
      screen.getByRole('heading', { level: 1, name: 'Inbox' })
    ).toBeInTheDocument();

    await user.click(within(nav).getByRole('button', { name: /Case/i }));
    expect(
      await screen.findByRole('heading', { level: 1 }, { timeout: 5000 })
    ).toBeInTheDocument();

    await user.click(within(nav).getByRole('button', { name: /Evidence/i }));
    expect(
      await screen.findByRole(
        'heading',
        { level: 1, name: 'Evidence log' },
        { timeout: 5000 }
      )
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Open verifier' }));
    expect(
      await screen.findByRole(
        'heading',
        { level: 1, name: 'Verify evidence pack' },
        { timeout: 5000 }
      )
    ).toBeInTheDocument();

    await user.click(within(nav).getByRole('button', { name: /Evidence/i }));
    await user.click(
      await screen.findByRole(
        'button',
        { name: 'Open demo walkthrough' },
        { timeout: 5000 }
      )
    );
    await user.click(
      await screen.findByRole(
        'button',
        { name: 'Open attack graph' },
        { timeout: 5000 }
      )
    );
    expect(
      await screen.findByRole(
        'heading',
        { level: 1, name: 'Attack graph' },
        { timeout: 5000 }
      )
    ).toBeInTheDocument();
  });

  it('walks all 5 steps honestly with Held image (Simulated) and Synthetic copy for tamper test passing then failing', async () => {
    const user = userEvent.setup();
    window.location.hash = '#demo';
    render(<App requireAuthOverride />);

    // Step 1: 3 accounts + honest Rohan early-warning note (never claims earlier warning)
    const step1 = screen.getByRole('heading', {
      name: '1. Three accounts escalating',
    }).closest('div')!;
    expect(step1).toHaveTextContent('@rohan_v92');
    expect(step1).toHaveTextContent('@night_owl.404');
    expect(step1).toHaveTextContent('@kiran_watch88');
    expect(step1).toHaveTextContent(/both first warn on Message 1/i);
    expect(step1).toHaveTextContent(/Hold one incoming message sooner/i);
    expect(step1).not.toHaveTextContent(/warns earlier than/i);

    // Step 2: live evidence-based links framed as leads only
    const step2 = screen.getByRole('heading', {
      name: '2. Evidence-based links',
    }).closest('div')!;
    expect(step2).toHaveTextContent(/Leads only, not proof/i);

    // Step 3: Held image (Simulated) — nothing is analysing the image
    const step3 = screen.getByRole('heading', {
      name: '3. Held image (Simulated)',
    }).closest('div')!;
    expect(step3).not.toHaveTextContent(/potentially manipulated/i);
    expect(step3).toHaveTextContent(/Nothing is analysing the image/i);
    const heldRegion = within(step3).getByRole('region', {
      name: 'Held image (Simulated)',
    });
    await user.click(
      within(heldRegion).getByRole('button', { name: 'Show placeholder' })
    );
    const keepHiddenBtn = within(heldRegion).getByRole('button', {
      name: 'Keep hidden',
    });
    expect(keepHiddenBtn).toHaveFocus();
    await user.click(
      within(heldRegion).getByRole('button', { name: 'Confirm show' })
    );
    expect(step3).toHaveTextContent(/Synthetic placeholder shown \(Simulated\)/i);

    // Step 4: export evidence pack summary
    expect(
      screen.getByRole('heading', { name: '4. Export the evidence pack' })
    ).toBeInTheDocument();

    // Step 5: Synthetic copy for tamper test — passes before change, fails after
    const step5 = screen.getByRole('heading', {
      name: '5. Changed record fails verification',
    }).closest('div')!;
    expect(step5).toHaveTextContent('Synthetic copy for tamper test');

    await waitFor(() => {
      expect(step5).toHaveTextContent(/Before change: Passed verification/i);
    });
    expect(step5).toHaveTextContent(/3 of 3 records checked/i);

    await user.click(
      within(step5).getByRole('button', { name: 'Alter record 2' })
    );
    const failureAlert = await within(step5).findByRole('alert', {
      name: 'Tamper test failure result',
    });
    expect(failureAlert).toHaveTextContent(/After change: Verification failed/i);
    expect(failureAlert).toHaveTextContent(/rec-0002/i);

    await user.click(
      within(step5).getByRole('button', { name: 'Restore synthetic copy' })
    );
    expect(
      within(step5).queryByRole('alert', { name: 'Tamper test failure result' })
    ).not.toBeInTheDocument();
  });

  it('confirms reset, explicitly warns about typed test messages and unsaved notes, resets demo data, and preserves an existing IndexedDB vault', async () => {
    const user = userEvent.setup();
    // Create a real encrypted vault so we can prove demo reset never wipes it.
    const { key } = await initializeVault('keep-vault-safe-2026');

    render(<App requireAuthOverride />);
    await user.click(screen.getByRole('button', { name: 'Enter VYRA ↗' }));

    // Add a typed test message in Inbox
    await user.click(screen.getByRole('button', { name: 'Check a new message' }));
    await user.type(
      screen.getByLabelText('Message text'),
      'Temporary typed demo test message'
    );
    await user.click(screen.getByRole('button', { name: 'Add and check' }));
    expect(
      screen.getByRole('heading', { level: 3, name: 'Test sender' })
    ).toBeInTheDocument();

    // Type an unsaved private note in Case
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    await user.click(within(nav).getByRole('button', { name: /Case/i }));
    const noteBox = await screen.findByLabelText(
      'Your private note',
      {},
      { timeout: 5000 }
    );
    await user.clear(noteBox);
    await user.type(noteBox, 'Unsaved private demo note');

    // Open Evidence -> Demo walkthrough -> Reset demo data
    await user.click(within(nav).getByRole('button', { name: /Evidence/i }));
    await user.click(
      await screen.findByRole(
        'button',
        { name: 'Open demo walkthrough' },
        { timeout: 5000 }
      )
    );
    await user.click(
      await screen.findByRole(
        'button',
        { name: 'Reset demo data' },
        { timeout: 5000 }
      )
    );

    const confirmGroup = screen.getByRole('group', {
      name: 'Confirm demo data reset',
    });
    expect(
      within(confirmGroup).getByRole('button', { name: 'Cancel' })
    ).toHaveFocus();
    expect(confirmGroup).toHaveTextContent(/typed test messages/i);
    expect(confirmGroup).toHaveTextContent(/unsaved private notes/i);
    expect(confirmGroup).toHaveTextContent(
      /encrypted IndexedDB vault.*will NOT be deleted or reset/i
    );

    await user.click(
      within(confirmGroup).getByRole('button', { name: 'Confirm reset' })
    );

    expect(
      screen.getByText(/encrypted IndexedDB vault was kept unchanged/i)
    ).toBeInTheDocument();

    // Typed test message removed from Inbox
    await user.click(within(nav).getByRole('button', { name: /Inbox/i }));
    expect(
      screen.queryByRole('button', { name: /Test sender/i })
    ).not.toBeInTheDocument();

    // Unsaved private note cleared back to saved value
    await user.click(within(nav).getByRole('button', { name: /Case/i }));
    expect(screen.getByLabelText('Your private note')).not.toHaveValue(
      'Unsaved private demo note'
    );

    // Existing IndexedDB vault still accessible (not wiped)
    const entries = await loadEncryptedChainEntries(key);
    expect(entries).toEqual([]);
  }, 15_000);
});
