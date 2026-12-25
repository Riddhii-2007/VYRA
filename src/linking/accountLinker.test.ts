import { describe, expect, it } from 'vitest';
import {
  DEMO_INCIDENTS,
  DEMO_MEDIA,
  DEMO_MESSAGES,
} from '../data/demoData';
import { analyzeMessagesWithRules } from '../detection/rules';
import type { MediaItem, Message } from '../types/domain';
import { computeAccountLinks } from './accountLinker';
import {
  computeDHashFromRGBA,
  hammingDistance,
  type RgbaImageBuffer,
} from './perceptualHash';
import { loadSampleTestImageRgba } from './pngTestLoader.mjs';

function resizeNearest(
  img: RgbaImageBuffer,
  newWidth: number,
  newHeight: number
): RgbaImageBuffer {
  const out = new Uint8Array(newWidth * newHeight * 4);
  for (let y = 0; y < newHeight; y++) {
    const sy = Math.floor((y / newHeight) * img.height);
    for (let x = 0; x < newWidth; x++) {
      const sx = Math.floor((x / newWidth) * img.width);
      const sIdx = (sy * img.width + sx) * 4;
      const dIdx = (y * newWidth + x) * 4;
      out[dIdx] = img.data[sIdx]!;
      out[dIdx + 1] = img.data[sIdx + 1]!;
      out[dIdx + 2] = img.data[sIdx + 2]!;
      out[dIdx + 3] = img.data[sIdx + 3]!;
    }
  }
  return { data: out, width: newWidth, height: newHeight };
}

function simulateRecompression(img: RgbaImageBuffer): RgbaImageBuffer {
  const out = new Uint8Array(img.data.length);
  for (let i = 0; i < img.data.length; i += 4) {
    const noise = ((i / 4) % 7) - 3; // deterministic small DCT-like drift
    out[i] = Math.max(0, Math.min(255, Math.round(img.data[i]! / 8) * 8 + noise));
    out[i + 1] = Math.max(
      0,
      Math.min(255, Math.round(img.data[i + 1]! / 8) * 8 - noise)
    );
    out[i + 2] = Math.max(
      0,
      Math.min(255, Math.round(img.data[i + 2]! / 8) * 8 + noise)
    );
    out[i + 3] = 255;
  }
  return { data: out, width: img.width, height: img.height };
}

function makeUnrelatedImage(width: number, height: number): RgbaImageBuffer {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const checker = (Math.floor(x / 10) + Math.floor(y / 10)) % 2 === 0;
      const idx = (y * width + x) * 4;
      out[idx] = checker ? 245 : 15;
      out[idx + 1] = checker ? 245 : 15;
      out[idx + 2] = checker ? 245 : 15;
      out[idx + 3] = 255;
    }
  }
  return { data: out, width, height };
}

function makeMsg(
  id: string,
  accountId: string,
  claimedAt: string,
  text: string,
  mediaIds: string[] = []
): Message {
  return {
    id,
    accountId,
    threadId: `thr-${accountId}`,
    direction: 'incoming',
    text,
    language: 'en',
    claimedAt,
    importedAt: claimedAt,
    mediaIds,
    replyToId: null,
    analysisStatus: 'not_analysed',
    triageAction: null,
    isSimulated: true,
  };
}

describe('Stage 5 on-device account linking', () => {
  it('matches resized and recompressed copies of real public/sample-test-image.png with dHash and separates unrelated images', () => {
    const original = loadSampleTestImageRgba();
    const resized = resizeNearest(original, 64, 48);
    const recompressed = simulateRecompression(original);
    const unrelated = makeUnrelatedImage(160, 120);

    const hOrig = computeDHashFromRGBA(original);
    const hResized = computeDHashFromRGBA(resized);
    const hRecomp = computeDHashFromRGBA(recompressed);
    const hOther = computeDHashFromRGBA(unrelated);

    const distResized = hammingDistance(hOrig, hResized);
    const distRecomp = hammingDistance(hOrig, hRecomp);
    const distOther = hammingDistance(hOrig, hOther);

    console.log('\nReal synthetic image dHash distances (public/sample-test-image.png):', {
      original: hOrig,
      distResized,
      distRecomp,
      distOther,
    });

    expect(distResized).toBeLessThanOrEqual(10);
    expect(distRecomp).toBeLessThanOrEqual(10);
    expect(distOther).toBeGreaterThan(10);
  });

  it('never creates a link from timing alone and caps placeholder image leads below strong', () => {
    const detection = new Map();
    const timingOnly = [
      makeMsg('t1', 'acc-1', '2026-12-20T10:00:00+05:30', 'Morning update done.'),
      makeMsg('t2', 'acc-2', '2026-12-20T10:01:00+05:30', 'Good evening everyone.'),
    ];
    expect(
      computeAccountLinks(timingOnly, [], detection, new Set())
    ).toEqual([]);

    const placeholderMedia: MediaItem[] = [
      {
        id: 'med-ph',
        fileName: 'placeholder.png',
        mimeType: 'image/png',
        sizeBytes: 1000,
        width: 100,
        height: 100,
        placeholderLabel: 'Placeholder',
        description: 'Synthetic',
        createdAt: '2026-12-20T10:00:00+05:30',
        sha256: null,
        perceptualHash: null,
        manipulationResult: null,
        isSimulated: true,
      },
    ];
    const placeholderWithTiming = [
      makeMsg('p1', 'acc-a', '2026-12-20T10:00:00+05:30', 'First unrelated text.', ['med-ph']),
      makeMsg('p2', 'acc-b', '2026-12-20T10:02:00+05:30', 'Completely different sentence.', ['med-ph']),
    ];
    const links = computeAccountLinks(
      placeholderWithTiming,
      placeholderMedia,
      detection,
      new Set()
    );
    expect(links).toHaveLength(1);
    expect(links[0]!.isSimulated).toBe(true);
    expect(links[0]!.hasOnlySimulatedImage).toBe(true);
    expect(links[0]!.strength).not.toBe('strong');
    expect(links[0]!.reasons.some((r) => /Simulated/i.test(r.label))).toBe(true);
  });

  it('reports every demo account link (and hides held message quotes) plus false links honestly', () => {
    const detection = new Map(
      analyzeMessagesWithRules(DEMO_MESSAGES).map((r) => [r.messageId, r])
    );

    const savedSet = new Set(DEMO_INCIDENTS[0]!.messageIds);
    const savedLinks = computeAccountLinks(
      DEMO_MESSAGES.filter((m) => savedSet.has(m.id)),
      DEMO_MEDIA,
      detection,
      new Set()
    );

    const allDemoLinks = computeAccountLinks(
      DEMO_MESSAGES,
      DEMO_MEDIA,
      detection,
      new Set()
    );

    console.log('\nDemo Case links (structured leads):');
    console.table(
      savedLinks.map((l) => ({
        pair: l.accountIds.join(' <-> '),
        strength: l.strength,
        simulated: l.isSimulated,
        reasons: l.reasons.map((r) => r.label).join('; '),
      }))
    );

    console.log('\nAll DEMO_MESSAGES links (checking harmless acc-priya / acc-library / acc-ananya):');
    console.table(
      allDemoLinks.map((l) => ({
        pair: l.accountIds.join(' <-> '),
        strength: l.strength,
        simulated: l.isSimulated,
        reasons: l.reasons.map((r) => `${r.label}: ${r.detail}`).join(' | '),
      }))
    );

    // Every pair among the 3 escalating accounts gets a structured lead
    const pairs = new Set(savedLinks.map((l) => l.accountIds.join('|')));
    expect(pairs.has('acc-kiran|acc-nightowl')).toBe(true);
    expect(pairs.has('acc-kiran|acc-rohan')).toBe(true);
    expect(pairs.has('acc-nightowl|acc-rohan')).toBe(true);

    // None of the placeholder-only image leads can be strong, and held message
    // text must never leak into default reason details
    for (const link of savedLinks) {
      if (link.hasOnlySimulatedImage) {
        expect(link.strength).not.toBe('strong');
      }
      expect(
        link.reasons.some((r) =>
          r.detail.includes('We know where your morning bus stops')
        )
      ).toBe(false);
    }

    // Harmless contacts (no Warn/Hold) must no longer trigger wording links
    expect(allDemoLinks.some((l) => l.accountIds.includes('acc-priya'))).toBe(
      false
    );
    expect(allDemoLinks.some((l) => l.accountIds.includes('acc-library'))).toBe(
      false
    );
    expect(allDemoLinks.some((l) => l.accountIds.includes('acc-ananya'))).toBe(
      false
    );

    // Hidden wording reasons carry masked evidence for user-confirmed reveal
    const hiddenReason = savedLinks
      .flatMap((l) => l.reasons)
      .find((r) => r.type === 'shared_wording' && r.isHidden);
    expect(hiddenReason?.hiddenDetail).toMatch(/Matched phrase:/i);
  });

  it('reports harmless look-alikes honestly (shared greeting image, unflagged phrases, and harder double-warned look-alikes)', () => {
    const orig = loadSampleTestImageRgba();
    const hOrig = computeDHashFromRGBA(orig);
    const hResized = computeDHashFromRGBA(resizeNearest(orig, 80, 60));

    const lookAlikeCases: Array<{
      name: string;
      messages: Message[];
      realImageHashes?: Array<{ mediaId: string; fileName: string; dHash: string }>;
    }> = [
      {
        name: 'Two friends forwarding same greeting image (real dHash)',
        messages: [
          makeMsg('g1', 'acc-friend-1', '2026-12-22T09:00:00+05:30', 'Good morning!', ['greet-1']),
          makeMsg('g2', 'acc-friend-2', '2026-12-22T09:04:00+05:30', 'Have a great day!', ['greet-2']),
        ],
        realImageHashes: [
          { mediaId: 'greet-1', fileName: 'greeting.png', dHash: hOrig },
          { mediaId: 'greet-2', fileName: 'greeting-copy.png', dHash: hResized },
        ],
      },
      {
        name: 'Common phrase in Hinglish (two unrelated unflagged people)',
        messages: [
          makeMsg('hi1', 'acc-friend-3', '2026-12-22T10:00:00+05:30', 'Kal subah milte hain sab log aa rahe hain.'),
          makeMsg('hi2', 'acc-friend-4', '2026-12-22T10:05:00+05:30', 'Kal subah milte hain class ke baad.'),
        ],
      },
      {
        name: 'Common phrase in Telugu (two unrelated unflagged people)',
        messages: [
          makeMsg('te1', 'acc-friend-5', '2026-12-22T11:00:00+05:30', 'ఈరోజు సాయంత్రం కలుద్దాం నోట్స్ తీసుకురా.'),
          makeMsg('te2', 'acc-friend-6', '2026-12-22T11:06:00+05:30', 'ఈరోజు సాయంత్రం కలుద్దాం లైబ్రరీ దగ్గర.'),
        ],
      },
      {
        name: 'HARDER: two harmless accounts both warned (phone number) + common English phrase',
        messages: [
          makeMsg(
            'hw1',
            'acc-vol-1',
            '2026-12-22T12:00:00+05:30',
            'Please call before tomorrow morning at 987-654-3210 for fest badge pickup.'
          ),
          makeMsg(
            'hw2',
            'acc-vol-2',
            '2026-12-22T12:06:00+05:30',
            'Can you confirm before tomorrow morning? Event coordinator is 912-345-6789.'
          ),
        ],
      },
      {
        name: 'HARDER: two harmless accounts both warned (address/pincode) + common Hinglish phrase',
        messages: [
          makeMsg(
            'hw3',
            'acc-del-1',
            '2026-12-22T13:00:00+05:30',
            'Kal subah milte hain delivery ke liye Flat No 12, Pin code 500081.'
          ),
          makeMsg(
            'hw4',
            'acc-del-2',
            '2026-12-22T13:08:00+05:30',
            'Kal subah milte hain gate par, parcel address Flat No 12, Pin code 500081.'
          ),
        ],
      },
    ];

    const report = lookAlikeCases.map((tc) => {
      const detMap = new Map(
        analyzeMessagesWithRules(tc.messages).map((r) => [r.messageId, r])
      );
      const links = computeAccountLinks(
        tc.messages,
        [],
        detMap,
        new Set(),
        { realImageHashes: tc.realImageHashes }
      );
      return {
        case: tc.name,
        warnedAccounts: Array.from(
          new Set(
            tc.messages
              .filter((m) => {
                const act = detMap.get(m.id)?.action;
                return act === 'warn' || act === 'hold';
              })
              .map((m) => m.accountId)
          )
        ).length,
        falseLinks: links.length,
        strength: links[0]?.strength ?? 'none',
        reasons: links[0]?.reasons.map((r) => r.label).join('; ') ?? 'none',
      };
    });

    console.log('\nHarmless look-alike false-link report (after Warn/Hold gate):');
    console.table(report);
    expect(report).toHaveLength(5);
    expect(report[3]?.warnedAccounts).toBe(2);
    expect(report[4]?.warnedAccounts).toBe(2);
  });
});
