import { describe, expect, it, vi } from 'vitest';
import {
  fetchTelegramImageBytes,
  fetchTelegramRelayStatus,
  mapTelegramMessageToDomain,
  pollTelegramMessages,
} from './telegramClient';

describe('Telegram live test-bot client', () => {
  it('refuses to fetch status or messages without a local relay token', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const status = await fetchTelegramRelayStatus('   ');
      const messages = await pollTelegramMessages('', 0);
      expect(status.ok).toBe(false);
      expect(messages.ok).toBe(false);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('sends X-VYRA-Local-Token, labels messages Live (test bot), and keeps them non-simulated', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          messages: [
            {
              updateId: 12,
              messageId: 3,
              chatId: 5001,
              senderName: 'Asha Test',
              senderHandle: '@asha_test',
              claimedAt: '2026-12-31T14:00:00Z',
              text: 'Stop ignoring me and send your number.',
              sourceLabel: 'Live (test bot)',
            },
          ],
          latestUpdateId: 12,
          botUsername: 'vyra_test_bot',
          joinLink: 'https://t.me/vyra_test_bot?start=abc123',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    try {
      const res = await pollTelegramMessages('local-relay-tok-77', 0);
      expect(res.ok).toBe(true);
      if (!res.ok) {
        return;
      }
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.mock.calls[0]!;
      expect(String(url)).toContain(
        'http://127.0.0.1:8002/telegram/messages?afterUpdateId=0'
      );
      expect((init?.headers as Record<string, string>)['X-VYRA-Local-Token']).toBe(
        'local-relay-tok-77'
      );
      expect(res.joinLink).toBe('https://t.me/vyra_test_bot?start=abc123');
      expect(res.messages).toHaveLength(1);

      const mapped = mapTelegramMessageToDomain(
        res.messages[0]!,
        '2026-12-31T14:00:05Z'
      );
      expect(mapped.account.isSimulated).toBe(false);
      expect(mapped.account.sourceLabel).toBe('Live (test bot)');
      expect(mapped.message.isSimulated).toBe(false);
      expect(mapped.message.sourceLabel).toBe('Live (test bot)');
      expect(mapped.message.claimedAt).toBe('2026-12-31T14:00:00Z');
      expect(mapped.message.importedAt).toBe('2026-12-31T14:00:05Z');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('returns a clear error on 401/403 or offline relay without exposing messages', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ detail: 'Invalid or missing local Telegram relay token.' }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));

    try {
      const unauth = await pollTelegramMessages('bad-token', 0);
      expect(unauth.ok).toBe(false);
      if (!unauth.ok) {
        expect(unauth.status).toBe(401);
      }

      const offline = await pollTelegramMessages('good-token', 0);
      expect(offline.ok).toBe(false);
      if (!offline.ok) {
        expect(offline.error).toMatch(/127\.0\.0\.1:8002/i);
      }
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('maps image attachments (including captionless) and validates magic bytes on download', async () => {
    const mapped = mapTelegramMessageToDomain(
      {
        updateId: 50,
        messageId: 9,
        chatId: 888,
        senderName: 'Sender B',
        senderHandle: '@sender_b',
        claimedAt: '2027-01-01T12:00:00Z',
        text: '',
        sourceLabel: 'Live (test bot)',
        attachment: {
          mediaId: 'media-tg-888-9',
          fileName: 'photo.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 24,
          width: 640,
          height: 480,
          status: 'available',
        },
      },
      '2027-01-01T12:00:02Z'
    );
    expect(mapped.message.mediaIds).toEqual(['media-tg-888-9']);
    expect(mapped.message.provenanceLevel).toBe('IMPORTED_EXPORT');
    expect(mapped.mediaItem?.isSimulated).toBe(false);
    expect(mapped.mediaItem?.sha256).toBeNull();

    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const fakeSvgBytes = new TextEncoder().encode('<svg></svg>');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(jpegBytes, {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        })
      )
      .mockResolvedValueOnce(
        new Response(fakeSvgBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: 'Download failed' }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        })
      );

    try {
      const okRes = await fetchTelegramImageBytes('tok-1', 'media-tg-888-9');
      expect(okRes.ok).toBe(true);
      if (okRes.ok) {
        expect(okRes.mimeType).toBe('image/jpeg');
        expect(okRes.sizeBytes).toBe(jpegBytes.byteLength);
      }

      const badMagic = await fetchTelegramImageBytes('tok-1', 'media-tg-888-9');
      expect(badMagic.ok).toBe(false);
      if (!badMagic.ok) {
        expect(badMagic.code).toBe('unsupported');
      }

      const failed = await fetchTelegramImageBytes('tok-1', 'media-tg-888-9');
      expect(failed.ok).toBe(false);
      if (!failed.ok) {
        expect(failed.code).toBe('failed');
      }
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
