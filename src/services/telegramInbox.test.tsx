import 'fake-indexeddb/auto';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { DEMO_INCIDENTS } from '../data/demoData';
import {
  loadEncryptedChainEntries,
  resetLocalVault,
  unlockVault,
} from '../storage/evidenceDb';

describe('Telegram live test-bot Inbox integration', () => {
  beforeEach(() => {
    window.location.hash = '';
    localStorage.clear();
    sessionStorage.clear();
  });

  it('requires local token, shows join link and Hold notice, auto-checks incoming live message, and clears on Quick hide', async () => {
    const user = userEvent.setup();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            configured: true,
            botUsername: 'vyra_test_bot',
            joinLink: 'https://t.me/vyra_test_bot?start=join-xyz',
            allowedChatCount: 1,
            staticAllowlistCount: 0,
            joinedChatCount: 1,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            messages: [
              {
                updateId: 42,
                messageId: 7,
                chatId: 9001,
                senderName: 'Test Contact',
                senderHandle: '@tg_contact',
                claimedAt: '2026-12-31T14:50:00Z',
                text: 'We know where you live. Watch your back.',
                sourceLabel: 'Live (test bot)',
              },
            ],
            latestUpdateId: 42,
            botUsername: 'vyra_test_bot',
            joinLink: 'https://t.me/vyra_test_bot?start=join-xyz',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    try {
      // No sign-in required for Inbox (Firebase configured with no user)
      render(<App requireAuthOverride />);
      await user.click(screen.getByRole('button', { name: 'Enter VYRA ↗' }));

      await user.click(
        screen.getByRole('button', { name: 'Live Telegram (test bot)' })
      );
      const panel = screen.getByLabelText('Live Telegram test-bot relay');
      expect(panel).toHaveTextContent(
        /This read-only test bot receives incoming messages only\. It cannot see your own replies on Telegram, including messages asking someone to stop or expressing discomfort\. Therefore, post-refusal warnings and discomfort-based checks do not run automatically for Telegram conversations\./i
      );
      expect(panel).toHaveTextContent(
        /Hold hides a message inside VYRA only, not in Telegram\./i
      );
      expect(
        within(panel).getByRole('button', { name: 'Connect' })
      ).toBeDisabled();
      expect(fetchSpy).not.toHaveBeenCalled();

      // Connect with in-memory local relay token
      await user.type(
        within(panel).getByLabelText('Local relay token'),
        'mem-tg-token-123'
      );
      await user.click(within(panel).getByRole('button', { name: 'Connect' }));

      // Join link shown once connected
      expect(
        await within(panel).findByText(
          'https://t.me/vyra_test_bot?start=join-xyz'
        )
      ).toBeInTheDocument();

      // Thread appears labelled Live (test bot) and is automatically checked/held without clicking any button
      const liveThreadBtn = await screen.findByRole('button', {
        name: /Test Contact/i,
      });
      expect(liveThreadBtn).toHaveTextContent('Live (test bot)');
      expect(liveThreadBtn).toHaveTextContent(/Held in Protected View/i);
      expect(
        screen.queryByText('We know where you live. Watch your back.')
      ).not.toBeInTheDocument();

      // Demo composer excludes live Telegram threads while keeping simulated threads selectable and working.
      await user.click(
        screen.getByRole('button', { name: 'Check a new message' })
      );
      const composer = screen.getByLabelText('Add and check a message');
      const convSelect = within(composer).getByLabelText(
        'Conversation'
      ) as HTMLSelectElement;
      const optionValues = Array.from(convSelect.options).map((o) => o.value);
      const optionLabels = Array.from(convSelect.options).map((o) => o.text);
      expect(optionValues).not.toContain('thr-tg-9001');
      expect(optionLabels.some((l) => /Test Contact/i.test(l))).toBe(false);
      expect(optionValues).toContain('thr-ananya');
      expect(optionValues).toContain('thr-new-test');

      await user.type(
        within(composer).getByLabelText('Message text'),
        'Simulated check message in demo thread'
      );
      await user.selectOptions(convSelect, 'thr-ananya');
      await user.click(
        within(composer).getByRole('button', { name: 'Add and check' })
      );
      expect(
        screen.queryByRole('button', { name: /Test Contact/i })
      ).toHaveTextContent(/1 message/i);
      await user.click(screen.getByRole('button', { name: /Ananya Rao/i }));
      const addedMatches = await screen.findAllByText(
        'Simulated check message in demo thread'
      );
      expect(addedMatches.length).toBeGreaterThanOrEqual(1);

      // Token never persisted in browser storage
      expect(localStorage.length).toBe(0);
      expect(sessionStorage.length).toBe(0);

      // Quick hide disconnects and hides live messages until token is re-entered
      await user.click(screen.getByRole('button', { name: 'Quick hide' }));
      await user.click(screen.getByRole('button', { name: 'Return' }));
      expect(
        screen.queryByRole('button', { name: /Test Contact/i })
      ).not.toBeInTheDocument();
      await user.click(
        screen.getByRole('button', { name: 'Live Telegram (test bot)' })
      );
      expect(screen.getByLabelText('Local relay token')).toHaveValue('');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('keeps Telegram images covered without auto-download, handles unsupported/failed downloads, imports explicitly with IMPORTED_EXPORT provenance, and isolates cases', async () => {
    await resetLocalVault();
    const user = userEvent.setup();
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('/telegram/status')) {
          return new Response(
            JSON.stringify({
              configured: true,
              botUsername: 'vyra_test_bot',
              joinLink: 'https://t.me/vyra_test_bot?start=join-img',
              allowedChatCount: 2,
              staticAllowlistCount: 0,
              joinedChatCount: 2,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/telegram/messages')) {
          return new Response(
            JSON.stringify({
              messages: [
                {
                  updateId: 1,
                  messageId: 1,
                  chatId: 1001,
                  senderName: 'Account Alpha',
                  senderHandle: '@alpha_img',
                  claimedAt: '2027-01-01T10:00:00Z',
                  text: 'Plain text message only.',
                  sourceLabel: 'Live (test bot)',
                  attachment: null,
                },
                {
                  updateId: 2,
                  messageId: 2,
                  chatId: 1001,
                  senderName: 'Account Alpha',
                  senderHandle: '@alpha_img',
                  claimedAt: '2027-01-01T10:01:00Z',
                  text: 'Here is a photo.',
                  sourceLabel: 'Live (test bot)',
                  attachment: {
                    mediaId: 'media-tg-1001-2',
                    fileName: 'alpha_photo.jpg',
                    mimeType: 'image/jpeg',
                    sizeBytes: jpegBytes.byteLength,
                    width: 640,
                    height: 480,
                    status: 'available',
                  },
                },
                {
                  updateId: 3,
                  messageId: 3,
                  chatId: 2002,
                  senderName: 'Account Beta',
                  senderHandle: '@beta_img',
                  claimedAt: '2027-01-01T10:02:00Z',
                  text: '',
                  sourceLabel: 'Live (test bot)',
                  attachment: {
                    mediaId: 'media-tg-2002-3',
                    fileName: 'beta_photo.jpg',
                    mimeType: 'image/jpeg',
                    sizeBytes: jpegBytes.byteLength,
                    width: 800,
                    height: 600,
                    status: 'available',
                  },
                },
                {
                  updateId: 4,
                  messageId: 4,
                  chatId: 1001,
                  senderName: 'Account Alpha',
                  senderHandle: '@alpha_img',
                  claimedAt: '2027-01-01T10:03:00Z',
                  text: '',
                  sourceLabel: 'Live (test bot)',
                  attachment: {
                    mediaId: 'media-tg-1001-4',
                    fileName: 'anim.gif',
                    mimeType: 'image/gif',
                    sizeBytes: 512,
                    width: 0,
                    height: 0,
                    status: 'unsupported',
                    reason: 'Only JPEG, PNG, and WebP images are supported.',
                  },
                },
              ],
              latestUpdateId: 4,
              botUsername: 'vyra_test_bot',
              joinLink: 'https://t.me/vyra_test_bot?start=join-img',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/telegram/media/media-tg-1001-2')) {
          return new Response(jpegBytes, {
            status: 200,
            headers: { 'Content-Type': 'image/jpeg' },
          });
        }
        if (url.includes('/telegram/media/media-tg-2002-3')) {
          return new Response(
            JSON.stringify({ detail: 'Failed to download image bytes from Telegram Bot API.' }),
            { status: 502, headers: { 'Content-Type': 'application/json' } }
          );
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      });

    try {
      render(<App requireAuthOverride />);
      await user.click(screen.getByRole('button', { name: 'Enter VYRA ↗' }));

      // Create encrypted vault first
      const nav = screen.getByRole('navigation', { name: 'Primary' });
      await user.click(within(nav).getByRole('button', { name: /Evidence/i }));
      await user.type(
        await screen.findByLabelText('Vault passphrase', {}, { timeout: 5000 }),
        'tg-image-vault-passphrase'
      );
      await user.click(screen.getByRole('button', { name: 'Set passphrase' }));
      await waitFor(() => {
        expect(
          screen.getByText('Encrypted evidence vault unlocked')
        ).toBeInTheDocument();
      });

      // Connect Telegram -> Inbox
      await user.click(within(nav).getByRole('button', { name: /Inbox/i }));
      await user.click(
        screen.getByRole('button', { name: 'Live Telegram (test bot)' })
      );
      const panel = screen.getByLabelText('Live Telegram test-bot relay');
      await user.type(
        within(panel).getByLabelText('Local relay token'),
        'mem-tg-img-tok'
      );
      await user.click(within(panel).getByRole('button', { name: 'Connect' }));

      // Separate threads appear for Account Alpha and Account Beta
      const alphaBtn = await screen.findByRole('button', {
        name: /Account Alpha/i,
      });
      const betaBtn = await screen.findByRole('button', {
        name: /Account Beta/i,
      });

      // ZERO auto-download happened during polling!
      expect(
        fetchSpy.mock.calls.some(([u]) => String(u).includes('/telegram/media/'))
      ).toBe(false);

      // Account Alpha: text message + covered JPEG + unsupported GIF (never labelled "safe" or "virus-free")
      await user.click(alphaBtn);
      expect(screen.getByText('Plain text message only.')).toBeInTheDocument();
      const alphaCard = screen.getByRole('region', {
        name: 'Live image attachment alpha_photo.jpg',
      });
      expect(alphaCard).toHaveTextContent(/covered by default/i);
      expect(alphaCard).not.toHaveTextContent(/\bsafe\b/i);
      expect(alphaCard).not.toHaveTextContent(/virus-free/i);

      const gifCard = screen.getByRole('region', {
        name: 'Live image attachment anim.gif',
      });
      expect(gifCard).toHaveTextContent(
        /Only JPEG, PNG, and WebP images are supported/i
      );

      // Explicit import into active demo case
      await user.click(
        within(alphaCard).getByRole('button', {
          name: 'Import image to active case',
        })
      );
      await waitFor(() => {
        expect(
          within(alphaCard).getByRole('button', {
            name: 'Image encrypted and saved',
          })
        ).toBeDisabled();
      });
      expect(alphaCard).toHaveTextContent(
        /Image encrypted and saved to active case\./i
      );

      // Account Beta: captionless image + failed download error handling
      await user.click(betaBtn);
      const betaCard = screen.getByRole('region', {
        name: 'Live image attachment beta_photo.jpg',
      });
      await user.click(
        within(betaCard).getByRole('button', { name: 'Load & open preview' })
      );
      expect(await within(betaCard).findByRole('alert')).toHaveTextContent(
        /Failed to download image bytes/i
      );

      // Evidence screen shows imported image with IMPORTED_EXPORT provenance and valid chain
      await user.click(within(nav).getByRole('button', { name: /Evidence/i }));
      await waitFor(() => {
        expect(
          screen.getByText(/Append-only chain valid \(1 sealed entr(y|ies)\)/i)
        ).toBeInTheDocument();
      });
      expect(
        screen.getAllByText('Imported from relay or export').length
      ).toBeGreaterThan(0);

      // Verify chain payload recorded incidentId, IMPORTED_EXPORT, and media byte hash
      const unlocked = await unlockVault('tg-image-vault-passphrase');
      const entries = await loadEncryptedChainEntries(unlocked.key);
      expect(entries).toHaveLength(1);
      expect(entries[0]!.entryType).toBe('attach_media');
      expect(entries[0]!.payload.incidentId).toBe(DEMO_INCIDENTS[0]!.id);
      expect(entries[0]!.payload.provenanceLevel).toBe('IMPORTED_EXPORT');
      expect(entries[0]!.mediaHashes['alpha_photo.jpg']).toMatch(/^[0-9a-f]{64}$/);

      // Create a new empty case -> imported image MUST NOT leak into it!
      await user.click(within(nav).getByRole('button', { name: /Case/i }));
      await user.click(
        await screen.findByRole('button', { name: 'New case' }, { timeout: 5000 })
      );
      const form = screen.getByRole('group', { name: 'Create a new case' });
      await user.type(
        within(form).getByLabelText('New case title'),
        'Other Empty Case'
      );
      await user.click(within(form).getByRole('button', { name: 'Create case' }));
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Other Empty Case' })
      ).toBeInTheDocument();
      await user.click(within(nav).getByRole('button', { name: /Evidence/i }));
      expect(
        screen.queryByRole('button', { name: entries[0]!.id })
      ).not.toBeInTheDocument();

      // Switch back to demo case -> sealed image record is still present
      await user.click(within(nav).getByRole('button', { name: /Case/i }));
      await user.selectOptions(
        screen.getByLabelText(/Active case/i),
        DEMO_INCIDENTS[0]!.id
      );
      await user.click(within(nav).getByRole('button', { name: /Evidence/i }));
      expect(
        screen.getAllByRole('button', { name: entries[0]!.id }).length
      ).toBeGreaterThan(0);

      // No request ever went to /timestamp with image bytes
      expect(
        fetchSpy.mock.calls.some(([u]) => String(u).includes('/timestamp'))
      ).toBe(false);
    } finally {
      fetchSpy.mockRestore();
    }
  }, 25_000);
});
