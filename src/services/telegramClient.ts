import type { Account, MediaItem, Message } from '../types/domain';
import { detectMessageLanguage } from '../detection/languageDetect';
import {
  MAX_IMAGE_BYTES,
  detectImageMimeFromBytes,
  type SupportedImageMime,
} from '../utils/imageSafety';

const DEFAULT_RELAY_URL = 'http://127.0.0.1:8002';

export interface TelegramImageAttachmentMeta {
  mediaId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  status: 'available' | 'oversized' | 'unsupported' | 'malformed';
  reason?: string | null;
}

export interface TelegramRelayMessage {
  updateId: number;
  messageId: number;
  chatId: number;
  senderName: string;
  senderHandle: string | null;
  claimedAt: string;
  text: string;
  sourceLabel: 'Live (test bot)';
  attachment?: TelegramImageAttachmentMeta | null;
}

export interface TelegramRelayStatus {
  configured: boolean;
  botUsername: string | null;
  joinLink: string | null;
  allowedChatCount: number;
  staticAllowlistCount: number;
  joinedChatCount: number;
}

export type TelegramPollResult =
  | {
      ok: true;
      messages: TelegramRelayMessage[];
      latestUpdateId: number;
      botUsername: string | null;
      joinLink: string | null;
    }
  | {
      ok: false;
      error: string;
      status?: number;
    };

export type TelegramStatusResult =
  | { ok: true; status: TelegramRelayStatus }
  | { ok: false; error: string; status?: number };

export type TelegramImageFetchResult =
  | {
      ok: true;
      bytes: Uint8Array;
      mimeType: SupportedImageMime;
      sizeBytes: number;
    }
  | {
      ok: false;
      error: string;
      code: 'unauthorized' | 'oversized' | 'unsupported' | 'malformed' | 'failed';
      status?: number;
    };

export function resolveTelegramRelayUrl(): string {
  const configured = import.meta.env.VITE_TELEGRAM_RELAY_URL;
  if (typeof configured === 'string' && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/, '');
  }
  return DEFAULT_RELAY_URL;
}

export async function fetchTelegramRelayStatus(
  localToken: string
): Promise<TelegramStatusResult> {
  const token = localToken.trim();
  if (!token) {
    return {
      ok: false,
      error:
        'Paste the local relay token printed when telegram_relay.py started.',
    };
  }

  let response: Response;
  try {
    response = await fetch(`${resolveTelegramRelayUrl()}/telegram/status`, {
      method: 'GET',
      headers: {
        'X-VYRA-Local-Token': token,
      },
    });
  } catch {
    return {
      ok: false,
      error:
        'Could not reach the local Telegram relay on 127.0.0.1:8002 (not running or offline).',
    };
  }

  if (!response.ok) {
    let detail = `Relay returned status ${response.status}.`;
    try {
      const body = (await response.json()) as { detail?: unknown };
      if (typeof body.detail === 'string' && body.detail.trim()) {
        detail = body.detail.trim();
      }
    } catch {
      // Keep fallback message.
    }
    return { ok: false, error: detail, status: response.status };
  }

  try {
    const data = (await response.json()) as TelegramRelayStatus;
    return { ok: true, status: data };
  } catch {
    return { ok: false, error: 'Could not read relay status response.' };
  }
}

function isValidAttachmentMeta(
  value: unknown
): value is TelegramImageAttachmentMeta {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const att = value as Partial<TelegramImageAttachmentMeta>;
  return (
    typeof att.mediaId === 'string' &&
    att.mediaId.trim().length > 0 &&
    typeof att.fileName === 'string' &&
    typeof att.mimeType === 'string' &&
    typeof att.sizeBytes === 'number' &&
    typeof att.width === 'number' &&
    typeof att.height === 'number' &&
    (att.status === 'available' ||
      att.status === 'oversized' ||
      att.status === 'unsupported' ||
      att.status === 'malformed')
  );
}

/**
 * Polls ONLY the local authenticated Telegram relay. Never fetches without
 * a non-empty local token kept in React memory. Never auto-downloads images.
 */
export async function pollTelegramMessages(
  localToken: string,
  afterUpdateId: number
): Promise<TelegramPollResult> {
  const token = localToken.trim();
  if (!token) {
    return {
      ok: false,
      error:
        'Paste the local relay token printed when telegram_relay.py started.',
    };
  }

  const url = `${resolveTelegramRelayUrl()}/telegram/messages?afterUpdateId=${Math.max(
    0,
    Math.floor(afterUpdateId)
  )}`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: {
        'X-VYRA-Local-Token': token,
      },
    });
  } catch {
    return {
      ok: false,
      error:
        'Could not reach the local Telegram relay on 127.0.0.1:8002 (not running or offline).',
    };
  }

  if (!response.ok) {
    let detail = `Relay returned status ${response.status}.`;
    try {
      const body = (await response.json()) as { detail?: unknown };
      if (typeof body.detail === 'string' && body.detail.trim()) {
        detail = body.detail.trim();
      }
    } catch {
      // Keep fallback message.
    }
    return { ok: false, error: detail, status: response.status };
  }

  try {
    const data = (await response.json()) as {
      messages?: unknown;
      latestUpdateId?: unknown;
      botUsername?: unknown;
      joinLink?: unknown;
    };
    const rawList = Array.isArray(data.messages) ? data.messages : [];
    const messages: TelegramRelayMessage[] = rawList
      .filter((item): item is TelegramRelayMessage => {
        if (!item || typeof item !== 'object') {
          return false;
        }
        const msg = item as Partial<TelegramRelayMessage>;
        const hasValidIds =
          typeof msg.updateId === 'number' &&
          typeof msg.messageId === 'number' &&
          typeof msg.chatId === 'number' &&
          typeof msg.text === 'string';
        if (!hasValidIds) {
          return false;
        }
        if (msg.attachment != null && !isValidAttachmentMeta(msg.attachment)) {
          return false;
        }
        return msg.text!.trim().length > 0 || Boolean(msg.attachment);
      })
      .map((item) => ({
        ...item,
        attachment: isValidAttachmentMeta(item.attachment)
          ? item.attachment
          : null,
        sourceLabel: 'Live (test bot)' as const,
      }));

    return {
      ok: true,
      messages,
      latestUpdateId:
        typeof data.latestUpdateId === 'number'
          ? data.latestUpdateId
          : afterUpdateId,
      botUsername:
        typeof data.botUsername === 'string' ? data.botUsername : null,
      joinLink: typeof data.joinLink === 'string' ? data.joinLink : null,
    };
  } catch {
    return { ok: false, error: 'Could not read relay messages response.' };
  }
}

/**
 * Fetches image bytes strictly from the authenticated local relay on explicit
 * user action. Verifies size limit and file signature (magic bytes).
 */
export async function fetchTelegramImageBytes(
  localToken: string,
  mediaId: string
): Promise<TelegramImageFetchResult> {
  const token = localToken.trim();
  if (!token) {
    return {
      ok: false,
      code: 'unauthorized',
      error:
        'Paste the local relay token printed when telegram_relay.py started.',
    };
  }
  const cleanId = mediaId.trim();
  if (!cleanId) {
    return {
      ok: false,
      code: 'malformed',
      error: 'Missing image attachment identifier.',
    };
  }

  let response: Response;
  try {
    response = await fetch(
      `${resolveTelegramRelayUrl()}/telegram/media/${encodeURIComponent(cleanId)}`,
      {
        method: 'GET',
        headers: {
          'X-VYRA-Local-Token': token,
        },
      }
    );
  } catch {
    return {
      ok: false,
      code: 'failed',
      error:
        'Could not reach the local Telegram relay to download this image.',
    };
  }

  if (!response.ok) {
    let detail = `Image download failed (status ${response.status}).`;
    try {
      const body = (await response.json()) as { detail?: unknown };
      if (typeof body.detail === 'string' && body.detail.trim()) {
        detail = body.detail.trim();
      }
    } catch {
      // Keep fallback error.
    }
    const code =
      response.status === 401 || response.status === 403
        ? 'unauthorized'
        : response.status === 413
          ? 'oversized'
          : response.status === 415
            ? 'unsupported'
            : response.status === 422
              ? 'malformed'
              : 'failed';
    return { ok: false, code, error: detail, status: response.status };
  }

  const contentLength = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > MAX_IMAGE_BYTES) {
    return {
      ok: false,
      code: 'oversized',
      error: 'Image exceeds the 5 MiB limit and was not loaded.',
    };
  }

  let buffer: ArrayBuffer;
  try {
    buffer = await response.arrayBuffer();
  } catch {
    return {
      ok: false,
      code: 'failed',
      error: 'Failed to read downloaded image bytes.',
    };
  }

  if (buffer.byteLength === 0) {
    return {
      ok: false,
      code: 'malformed',
      error: 'Downloaded image file was empty.',
    };
  }

  if (buffer.byteLength > MAX_IMAGE_BYTES) {
    return {
      ok: false,
      code: 'oversized',
      error: 'Image exceeds the 5 MiB limit and was not loaded.',
    };
  }

  const bytes = new Uint8Array(buffer);
  const detectedMime = detectImageMimeFromBytes(bytes);
  if (!detectedMime) {
    return {
      ok: false,
      code: 'unsupported',
      error:
        'File signature is not a supported JPEG, PNG, or WebP image.',
    };
  }

  return {
    ok: true,
    bytes,
    mimeType: detectedMime,
    sizeBytes: buffer.byteLength,
  };
}

export function mapTelegramMessageToDomain(
  item: TelegramRelayMessage,
  importedAt: string
): { account: Account; message: Message; mediaItem: MediaItem | null } {
  const accountId = `acc-tg-${item.chatId}`;
  const threadId = `thr-tg-${item.chatId}`;
  const handle = item.senderHandle ?? `tg_chat_${item.chatId}`;
  const account: Account = {
    id: accountId,
    handle,
    displayName: item.senderName || 'Telegram sender',
    platform: 'Telegram (test bot)',
    contextNote: 'Live (test bot) private chat. Read-only relay.',
    createdAt: item.claimedAt,
    isSimulated: false,
    sourceLabel: 'Live (test bot)',
    provenanceLevel: 'IMPORTED_EXPORT',
  };

  let mediaItem: MediaItem | null = null;
  if (item.attachment) {
    mediaItem = {
      id: item.attachment.mediaId,
      fileName: item.attachment.fileName,
      mimeType: item.attachment.mimeType,
      sizeBytes: item.attachment.sizeBytes,
      width: item.attachment.width,
      height: item.attachment.height,
      placeholderLabel: 'Telegram image attachment',
      description:
        item.attachment.reason ??
        'Received via local read-only Telegram test-bot relay. Covered until you tap to preview.',
      createdAt: item.claimedAt,
      sha256: null,
      perceptualHash: null,
      manipulationResult: null,
      isSimulated: false,
    };
  }

  const message: Message = {
    id: `msg-tg-${item.chatId}-${item.messageId}`,
    accountId,
    threadId,
    direction: 'incoming',
    text: item.text,
    language: detectMessageLanguage(item.text),
    claimedAt: item.claimedAt,
    importedAt,
    mediaIds: mediaItem ? [mediaItem.id] : [],
    replyToId: null,
    analysisStatus: 'not_analysed',
    triageAction: null,
    isSimulated: false,
    sourceLabel: 'Live (test bot)',
    provenanceLevel: 'IMPORTED_EXPORT',
  };

  return { account, message, mediaItem };
}
