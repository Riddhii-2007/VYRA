import { describe, expect, it } from 'vitest';
import {
  importChatExportFile,
  parseWhatsAppTranscript,
} from './chatExportImport';

/** Builds a minimal uncompressed (STORE method 0) ZIP archive for testing. */
function buildStoredZip(files: Array<{ name: string; content: string }>): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const dataBytes = encoder.encode(file.content);

    const local = new Uint8Array(30 + nameBytes.length + dataBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true); // stored
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(dataBytes, 30 + nameBytes.length);
    localParts.push(local);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 0, true); // stored
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    cdParts.push(cd);

    offset += local.length;
  }

  const cdSize = cdParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const total = offset + cdSize + eocd.length;
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const p of [...localParts, ...cdParts, eocd]) {
    out.set(p, cursor);
    cursor += p.length;
  }
  return out;
}

describe('chatExportImport', () => {
  it('parses Android WhatsApp exports with multiline messages, language ID, self replies, and skipped media/system lines', () => {
    const transcript = [
      '24/12/2026, 21:00 - Messages and calls are end-to-end encrypted. No one outside of this chat can read them.',
      '24/12/2026, 21:05 - Rohan: Are you alone tonight?',
      'Come to my room.',
      '24/12/2026, 21:06 - Meera: Please stop messaging me.',
      '24/12/2026, 21:07 - Rohan: <Media omitted>',
      '24/12/2026, 21:08 - Rohan: Ek secret baat hai, kisi ko mat batana.',
      '24/12/2026, 21:09 - Rohan: నా అడ్రస్ చెప్పడం నాకు ఇష్టం లేదు.',
    ].join('\n');

    const parsed = parseWhatsAppTranscript(transcript, 'WhatsApp Chat with Rohan.txt', {
      selfSenderName: 'Meera',
      importedAt: '2027-01-02T12:00:00.000Z',
    });

    expect(parsed.messages).toHaveLength(4);
    expect(parsed.skippedSystemLines).toBe(1);
    expect(parsed.skippedMediaReferences).toBe(1);
    expect(parsed.warnings.some((w) => w.includes('never auto-opened'))).toBe(true);

    // Provenance and claimed/imported separation
    for (const msg of parsed.messages) {
      expect(msg.isSimulated).toBe(false);
      expect(msg.sourceLabel).toBe('Imported chat');
      expect(msg.provenanceLevel).toBe('IMPORTED_EXPORT');
      expect(msg.importedAt).toBe('2027-01-02T12:00:00.000Z');
      expect(msg.claimedAt).not.toBe(msg.importedAt);
    }

    expect(parsed.messages[0]?.text).toBe('Are you alone tonight?\nCome to my room.');
    expect(parsed.messages[0]?.direction).toBe('incoming');
    expect(parsed.messages[0]?.language).toBe('en');

    expect(parsed.messages[1]?.direction).toBe('outgoing');
    expect(parsed.messages[1]?.threadId).toBe(parsed.messages[0]?.threadId);

    expect(parsed.messages[2]?.language).toBe('hinglish');
    expect(parsed.messages[3]?.language).toBe('te');

    // Deterministic IDs prevent duplicates on re-import
    const reParsed = parseWhatsAppTranscript(transcript, 'WhatsApp Chat with Rohan.txt', {
      selfSenderName: 'Meera',
      importedAt: '2027-01-02T15:00:00.000Z',
    });
    expect(reParsed.messages.map((m) => m.id)).toEqual(
      parsed.messages.map((m) => m.id)
    );
  });

  it('parses iOS bracketed timestamps and 12-hour AM/PM clocks', () => {
    const transcript = [
      '\u200e[25/12/26, 9:14:05 PM] Sender X: Send me ur address',
      '[25/12/26, 9:15:10 AM] Sender X: Good morning',
    ].join('\n');

    const parsed = parseWhatsAppTranscript(transcript, 'ios_export.txt', {
      importedAt: '2027-01-02T12:00:00.000Z',
    });

    expect(parsed.messages).toHaveLength(2);
    expect(new Date(parsed.messages[0]!.claimedAt).getHours()).toBe(21);
    expect(new Date(parsed.messages[1]!.claimedAt).getHours()).toBe(9);
  });

  it('imports .txt from a .zip locally and lists media files without auto-opening them', async () => {
    const zipBytes = buildStoredZip([
      {
        name: '_chat.txt',
        content: '26/12/2026, 10:00 - Account Z: I will leak your private photo.\n',
      },
      {
        name: 'IMG-20261226-WA0001.jpg',
        content: 'not-auto-opened-binary-placeholder',
      },
    ]);
    const zipFile = new File([zipBytes], 'whatsapp_export.zip', {
      type: 'application/zip',
    });

    const parsed = await importChatExportFile(zipFile, {
      importedAt: '2027-01-02T12:00:00.000Z',
    });

    expect(parsed.format).toBe('zip');
    expect(parsed.messages).toHaveLength(1);
    expect(parsed.messages[0]?.provenanceLevel).toBe('IMPORTED_EXPORT');
    expect(parsed.unopenedMediaFiles).toEqual(['IMG-20261226-WA0001.jpg']);
    expect(parsed.warnings.some((w) => w.includes('not auto-opened'))).toBe(true);
  });

  it('blocks unsafe zip traversal paths and unsupported extensions', async () => {
    const evilZip = buildStoredZip([
      { name: '../evil.txt', content: '26/12/2026, 10:00 - A: hi' },
    ]);
    const evilFile = new File([evilZip], 'evil.zip', { type: 'application/zip' });
    await expect(importChatExportFile(evilFile)).rejects.toThrow(/unsafe file path/i);

    const badFile = new File(['hello'], 'notes.pdf', { type: 'application/pdf' });
    await expect(importChatExportFile(badFile)).rejects.toThrow(/Unsupported file type/i);
  });
});
