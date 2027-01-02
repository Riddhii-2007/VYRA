import { detectMessageLanguage } from '../detection/languageDetect';
import type { Account, Message } from '../types/domain';

export const MAX_CHAT_EXPORT_BYTES = 5 * 1024 * 1024; // 5 MiB uncompressed text cap
export const MAX_ZIP_ENTRIES = 50;

export interface ParsedChatExport {
  sourceFileName: string;
  format: 'txt' | 'zip';
  accounts: Account[];
  messages: Message[];
  skippedSystemLines: number;
  skippedMediaReferences: number;
  /** File names of media entries noticed inside a .zip (never auto-opened). */
  unopenedMediaFiles: string[];
  warnings: string[];
}

export interface ChatExportImportOptions {
  /** Optional sender display name representing the user ("You"). */
  selfSenderName?: string;
  /** Optional fixed import timestamp for deterministic tests. */
  importedAt?: string;
  /** Date order for ambiguous slash dates (defaults to day-first for en-IN). */
  dateOrder?: 'DMY' | 'MDY';
}

// Android: "24/12/2026, 21:14 - Rahul: Hello" or "12/24/26, 9:14 pm - Rahul: Hello"
const ANDROID_LINE_RE =
  /^(\d{1,2}\/\d{1,2}\/\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]\.?m\.?)?)\s*[-\u2013\u2014]\s+(.+)$/i;

// iOS: "[24/12/26, 9:14:05 PM] Rahul: Hello"
const IOS_LINE_RE =
  /^\[(\d{1,2}\/\d{1,2}\/\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]\.?m\.?)?)\]\s+(.+)$/i;

const MEDIA_OMITTED_RE =
  /^(?:<Media omitted>|image omitted|video omitted|audio omitted|sticker omitted|document omitted|GIF omitted)$/i;

const ATTACHED_FILE_RE = /\(file attached\)\s*$/i;

const SYSTEM_NOTICE_RE =
  /messages and calls are end-to-end encrypted|created group|added you|changed the subject|changed this group|left$|removed |joined using|security code changed/i;

const MEDIA_EXT_RE = /\.(?:jpe?g|png|webp|gif|mp4|mov|pdf|opus|ogg|m4a|mp3|wav)$/i;

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function slugifyHandle(name: string): string {
  const cleaned = name
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);
  return cleaned || `sender_${fnv1aHex(name).slice(0, 6)}`;
}

function stripBidiControls(line: string): string {
  return line.replace(/[\u200e\u200f\u202a-\u202e\ufeff]/g, '');
}

function parseWhatsAppTimestamp(
  datePart: string,
  timePart: string,
  dateOrder: 'DMY' | 'MDY',
  fallbackIso: string
): string {
  const datePieces = datePart.split('/').map((n) => Number.parseInt(n, 10));
  if (datePieces.length !== 3 || datePieces.some((n) => !Number.isFinite(n))) {
    return fallbackIso;
  }
  const [p1, p2, rawYear] = datePieces as [number, number, number];
  const year = rawYear < 100 ? 2000 + rawYear : rawYear;
  let day = dateOrder === 'MDY' ? p2 : p1;
  let month = dateOrder === 'MDY' ? p1 : p2;

  // Resolve unambiguous slash dates regardless of configured default.
  if (p1 > 12 && p2 <= 12) {
    day = p1;
    month = p2;
  } else if (p2 > 12 && p1 <= 12) {
    month = p1;
    day = p2;
  }

  const timeClean = timePart.trim().replace(/\./g, '').toLowerCase();
  const meridiemMatch = timeClean.match(/\s*(am|pm)$/);
  const meridiem = meridiemMatch?.[1] ?? null;
  const clock = timeClean.replace(/\s*(am|pm)$/, '').trim();
  const clockPieces = clock.split(':').map((n) => Number.parseInt(n, 10));
  if (clockPieces.length < 2 || clockPieces.some((n) => !Number.isFinite(n))) {
    return fallbackIso;
  }
  let hour = clockPieces[0]!;
  const minute = clockPieces[1]!;
  const second = clockPieces[2] ?? 0;

  if (meridiem === 'pm' && hour < 12) {
    hour += 12;
  } else if (meridiem === 'am' && hour === 12) {
    hour = 0;
  }

  const parsed = new Date(year, month - 1, day, hour, minute, second);
  if (Number.isNaN(parsed.getTime())) {
    return fallbackIso;
  }
  return parsed.toISOString();
}

function splitSenderAndText(rest: string): { sender: string; text: string } | null {
  const colonIdx = rest.indexOf(': ');
  if (colonIdx <= 0) {
    return null;
  }
  const sender = rest.slice(0, colonIdx).trim();
  const text = rest.slice(colonIdx + 2);
  if (!sender || sender.length > 80) {
    return null;
  }
  return { sender, text };
}

/**
 * Pure client-side parser for WhatsApp exported `.txt` chat transcripts.
 * Never makes network calls, never auto-opens media attachments, and preserves
 * `IMPORTED_EXPORT` provenance with separate `claimedAt` and `importedAt`.
 */
export function parseWhatsAppTranscript(
  rawText: string,
  sourceFileName: string,
  options: ChatExportImportOptions = {}
): ParsedChatExport {
  const importedAt = options.importedAt ?? new Date().toISOString();
  const dateOrder = options.dateOrder ?? 'DMY';
  const selfName = options.selfSenderName?.trim().toLowerCase() ?? '';
  const warnings: string[] = [];

  if (rawText.length > MAX_CHAT_EXPORT_BYTES) {
    throw new Error('Chat export text exceeds the 5 MiB safety limit.');
  }

  const lines = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const rawEntries: Array<{
    claimedAt: string;
    sender: string;
    text: string;
  }> = [];

  let skippedSystemLines = 0;
  let skippedMediaReferences = 0;
  let current: { claimedAt: string; sender: string; text: string } | null = null;

  for (const rawLine of lines) {
    const line = stripBidiControls(rawLine);
    const match = line.match(ANDROID_LINE_RE) ?? line.match(IOS_LINE_RE);
    if (match) {
      if (current) {
        rawEntries.push(current);
        current = null;
      }
      const [, datePart, timePart, rest] = match as [
        string,
        string,
        string,
        string,
      ];
      const split = splitSenderAndText(rest);
      if (!split) {
        if (SYSTEM_NOTICE_RE.test(rest) || rest.trim().length > 0) {
          skippedSystemLines += 1;
        }
        continue;
      }
      const claimedAt = parseWhatsAppTimestamp(
        datePart,
        timePart,
        dateOrder,
        importedAt
      );
      current = { claimedAt, sender: split.sender, text: split.text };
    } else if (current) {
      current.text = `${current.text}\n${line}`;
    } else if (line.trim().length > 0) {
      skippedSystemLines += 1;
    }
  }
  if (current) {
    rawEntries.push(current);
  }

  const threadSeed = slugifyHandle(sourceFileName.replace(/\.(?:txt|zip)$/i, ''));
  const accountMap = new Map<string, Account>();
  const messages: Message[] = [];
  const seenIds = new Set<string>();

  for (const entry of rawEntries) {
    const trimmedText = entry.text.trim();
    if (!trimmedText) {
      continue;
    }
    if (MEDIA_OMITTED_RE.test(trimmedText)) {
      skippedMediaReferences += 1;
      continue;
    }
    if (ATTACHED_FILE_RE.test(trimmedText)) {
      skippedMediaReferences += 1;
      const caption = trimmedText.replace(/^[^\n]*\(file attached\)\s*/i, '').trim();
      if (!caption) {
        continue;
      }
    }

    const isSelf =
      selfName.length > 0 && entry.sender.toLowerCase() === selfName;
    const senderSlug = slugifyHandle(entry.sender);
    const accountId = isSelf
      ? 'acc-imp-self'
      : `acc-imp-${fnv1aHex(`${threadSeed}|${senderSlug}`).slice(0, 8)}`;

    if (!accountMap.has(accountId)) {
      accountMap.set(accountId, {
        id: accountId,
        handle: `@${senderSlug}`,
        displayName: entry.sender,
        platform: 'Imported chat',
        contextNote: isSelf
          ? 'Marked by you as your outgoing replies in the imported transcript.'
          : 'Sender from an exported chat transcript (not verified by VYRA).',
        createdAt: entry.claimedAt,
        isSimulated: false,
        isSelf: isSelf || undefined,
        sourceLabel: 'Imported chat',
        provenanceLevel: 'IMPORTED_EXPORT',
      });
    }

    const threadId = isSelf
      ? `thr-imp-${threadSeed}`
      : `thr-imp-${fnv1aHex(`${threadSeed}|${senderSlug}`).slice(0, 8)}`;
    const msgHash = fnv1aHex(
      `${threadId}|${entry.claimedAt}|${entry.sender}|${trimmedText}`
    );
    const msgId = `msg-imp-${msgHash}`;
    if (seenIds.has(msgId)) {
      continue;
    }
    seenIds.add(msgId);

    messages.push({
      id: msgId,
      accountId,
      threadId,
      direction: isSelf ? 'outgoing' : 'incoming',
      text: trimmedText,
      language: detectMessageLanguage(trimmedText),
      claimedAt: entry.claimedAt,
      importedAt,
      mediaIds: [],
      replyToId: null,
      analysisStatus: 'not_analysed',
      triageAction: null,
      isSimulated: false,
      sourceLabel: 'Imported chat',
      provenanceLevel: 'IMPORTED_EXPORT',
    });
  }

  // Assign outgoing replies to the first incoming thread in this export when known.
  const firstIncomingThread = messages.find((m) => m.direction === 'incoming')?.threadId;
  if (firstIncomingThread) {
    for (const msg of messages) {
      if (msg.direction === 'outgoing' && msg.threadId === `thr-imp-${threadSeed}`) {
        msg.threadId = firstIncomingThread;
      }
    }
  }

  if (messages.length === 0) {
    warnings.push(
      'No chat messages matched the WhatsApp export format. Check that the file is a plain-text WhatsApp export.'
    );
  }
  if (skippedMediaReferences > 0) {
    warnings.push(
      `${skippedMediaReferences} media reference${
        skippedMediaReferences === 1 ? ' was' : 's were'
      } skipped (embedded files are never auto-opened). Attach real image files inside Evidence if needed.`
    );
  }

  return {
    sourceFileName,
    format: 'txt',
    accounts: Array.from(accountMap.values()),
    messages,
    skippedSystemLines,
    skippedMediaReferences,
    unopenedMediaFiles: [],
    warnings,
  };
}

function isUnsafeZipPath(entryName: string): boolean {
  const normalized = entryName.replace(/\\/g, '/');
  if (!normalized || normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    return true;
  }
  return normalized.split('/').some((seg) => seg === '..');
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error(
      'This browser cannot decompress deflated .zip entries. Export or extract the .txt file and import it directly.'
    );
  }
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const stream = new Blob([copy])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

interface ZipParsedEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function readZipCentralDirectory(bytes: Uint8Array): ZipParsedEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minEocdOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;

  for (let i = bytes.length - 22; i >= minEocdOffset; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Selected file is not a valid .zip archive.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error(
      `Archive contains ${totalEntries} entries (limit is ${MAX_ZIP_ENTRIES}). Extract the chat .txt file and import it directly.`
    );
  }
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');
  const entries: ZipParsedEntry[] = [];
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== 0x02014b50) {
      throw new Error('Archive directory is malformed or truncated.');
    }
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);
    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLen);
    const name = decoder.decode(nameBytes);

    if (isUnsafeZipPath(name)) {
      throw new Error('Archive contains an unsafe file path and was blocked.');
    }

    entries.push({
      name,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    cursor += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

async function extractZipEntryBytes(
  bytes: Uint8Array,
  entry: ZipParsedEntry
): Promise<Uint8Array> {
  if (entry.uncompressedSize > MAX_CHAT_EXPORT_BYTES) {
    throw new Error('Chat text inside the archive exceeds the 5 MiB safety limit.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offset = entry.localHeaderOffset;
  if (offset + 30 > bytes.length || view.getUint32(offset, true) !== 0x04034b50) {
    throw new Error('Archive entry header is malformed.');
  }
  const nameLen = view.getUint16(offset + 26, true);
  const extraLen = view.getUint16(offset + 28, true);
  const dataStart = offset + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > bytes.length) {
    throw new Error('Archive entry data is truncated.');
  }
  const raw = bytes.subarray(dataStart, dataEnd);

  let out: Uint8Array;
  if (entry.method === 0) {
    out = raw;
  } else if (entry.method === 8) {
    out = await inflateRawBytes(raw);
  } else {
    throw new Error(`Unsupported .zip compression method (${entry.method}).`);
  }

  if (out.byteLength > MAX_CHAT_EXPORT_BYTES) {
    throw new Error('Decompressed chat text exceeds the 5 MiB safety limit.');
  }
  return out;
}

/**
 * Reads a user-selected WhatsApp `.txt` or `.zip` export entirely on device.
 * Media files inside `.zip` archives are recorded by name only and never
 * auto-opened or auto-uploaded.
 */
export async function importChatExportFile(
  file: File,
  options: ChatExportImportOptions = {}
): Promise<ParsedChatExport> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.zip')) {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const entries = readZipCentralDirectory(bytes);
    const txtEntry = entries.find((e) => e.name.toLowerCase().endsWith('.txt'));
    if (!txtEntry) {
      throw new Error('No .txt chat transcript was found inside this .zip archive.');
    }
    const unopenedMediaFiles = entries
      .filter((e) => MEDIA_EXT_RE.test(e.name))
      .map((e) => e.name.split('/').pop() ?? e.name);
    const textBytes = await extractZipEntryBytes(bytes, txtEntry);
    const text = new TextDecoder('utf-8').decode(textBytes);
    const parsed = parseWhatsAppTranscript(text, file.name, options);
    const warnings = [...parsed.warnings];
    if (unopenedMediaFiles.length > 0) {
      warnings.push(
        `${unopenedMediaFiles.length} media file${
          unopenedMediaFiles.length === 1 ? '' : 's'
        } inside the .zip were not auto-opened. Attach selected images manually in Evidence.`
      );
    }
    return {
      ...parsed,
      format: 'zip',
      unopenedMediaFiles,
      warnings,
    };
  }

  if (lower.endsWith('.txt')) {
    if (file.size > MAX_CHAT_EXPORT_BYTES) {
      throw new Error('Chat export file exceeds the 5 MiB safety limit.');
    }
    const text = await file.text();
    return parseWhatsAppTranscript(text, file.name, options);
  }

  throw new Error('Unsupported file type. Select a WhatsApp .txt or .zip export.');
}
