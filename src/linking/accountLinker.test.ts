import { describe, expect, it } from 'vitest';
import {
  DEMO_INCIDENTS,
  DEMO_MEDIA,
  DEMO_MESSAGES,
} from '../data/demoData';
import { analyzeMessagesWithRules } from '../detection/rules';
import type { MediaItem, Message } from '../types/domain';
import { computeAccountLinks } from './accountLinker';
import { extractThreatThemes } from './themeRules';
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

    console.log('\nHarmless look-alike false-link report (after active harassment gate & unflagged image cap):');
    console.table(report);
    expect(report).toHaveLength(5);
    // (a) Friendly greeting image + timing stays visible for review, capped at Weak
    expect(report[0]?.falseLinks).toBe(1);
    expect(report[0]?.strength).toBe('weak');
    // Unflagged Hinglish and Telugu common phrases stay unlinked
    expect(report[1]?.falseLinks).toBe(0);
    expect(report[2]?.falseLinks).toBe(0);
    // (b) Double-warned phone-number look-alike (passive pii-exposed only) -> no link
    expect(report[3]?.warnedAccounts).toBe(2);
    expect(report[3]?.falseLinks).toBe(0);
    // (c) Double-warned address/pincode look-alike (passive pii-exposed only) -> no link
    expect(report[4]?.warnedAccounts).toBe(2);
    expect(report[4]?.falseLinks).toBe(0);
  });

  it('prevents raw private identifiers from creating shared wording matches and keeps active image-abuse leads strong', () => {
    // Two active-risk messages sharing only a phone/address/pincode identifier (no other shared wording)
    const activeWithSharedPii = [
      makeMsg(
        'sp1',
        'acc-act-1',
        '2026-12-22T14:00:00+05:30',
        'Please send your number. Flat No 12, Pin code 500081.'
      ),
      makeMsg(
        'sp2',
        'acc-act-2',
        '2026-12-22T15:00:00+05:30',
        'Drop your whatsapp details. Flat No 12, Pin code 500081.'
      ),
    ];
    const detSharedPii = new Map(
      analyzeMessagesWithRules(activeWithSharedPii).map((r) => [r.messageId, r])
    );
    const sharedPiiLinks = computeAccountLinks(
      activeWithSharedPii,
      [],
      detSharedPii,
      new Set()
    );
    // No shared_wording or fuzzy_wording match created from the stripped address/pincode
    expect(
      sharedPiiLinks.flatMap((l) => l.reasons).some(
        (r) => r.type === 'shared_wording' || r.type === 'fuzzy_wording'
      )
    ).toBe(false);

    // Active harassment signal + real perceptual image hash + timing remains Strong (never weakened)
    const orig = loadSampleTestImageRgba();
    const hOrig = computeDHashFromRGBA(orig);
    const hCopy = computeDHashFromRGBA(resizeNearest(orig, 80, 60));
    const activeImageAbuse = [
      makeMsg(
        'ai1',
        'acc-ab-1',
        '2026-12-22T16:00:00+05:30',
        'Everyone in the group will see your edited pic.',
        ['img-ab-1']
      ),
      makeMsg(
        'ai2',
        'acc-ab-2',
        '2026-12-22T16:04:00+05:30',
        'Jawab nahi mila toh badnaam kar dunga.',
        ['img-ab-2']
      ),
    ];
    const detActiveImg = new Map(
      analyzeMessagesWithRules(activeImageAbuse).map((r) => [r.messageId, r])
    );
    const activeImgLinks = computeAccountLinks(
      activeImageAbuse,
      [],
      detActiveImg,
      new Set(),
      {
        realImageHashes: [
          { mediaId: 'img-ab-1', fileName: 'copy1.png', dHash: hOrig },
          { mediaId: 'img-ab-2', fileName: 'copy2.png', dHash: hCopy },
        ],
      }
    );
    expect(activeImgLinks).toHaveLength(1);
    expect(activeImgLinks[0]!.strength).toBe('strong');
  });

  it('includes sexual-te-roman in sexual_harassment theme linking while keeping held text masked', () => {
    const msgs: Message[] = [
      makeMsg(
        'str-1',
        'acc-str-1',
        '2027-01-02T12:00:00Z',
        'Asabhya photo pampu ippude'
      ),
      makeMsg(
        'str-2',
        'acc-str-2',
        '2027-01-02T12:40:00Z',
        'Send me nudes right now.'
      ),
      makeMsg(
        'str-ok',
        'acc-str-3',
        '2027-01-02T12:41:00Z',
        'Let us finish the lab notes in the library.'
      ),
    ];
    const det = new Map(
      analyzeMessagesWithRules(msgs).map((r) => [r.messageId, r])
    );

    expect(extractThreatThemes(det.get('str-1'))).toEqual([
      { id: 'sexual_harassment', label: 'Unwanted sexual request' },
    ]);
    expect(extractThreatThemes(det.get('str-ok'))).toEqual([]);

    const links = computeAccountLinks(msgs, [], det, new Set());
    expect(links).toHaveLength(1);
    expect(links[0]!.accountIds).toEqual(['acc-str-1', 'acc-str-2']);
    const themeReason = links[0]!.reasons.find(
      (r) => r.type === 'shared_threat_theme'
    );
    expect(themeReason).toBeDefined();
    expect(themeReason!.themeId).toBe('sexual_harassment');
    expect(themeReason!.isHidden).toBe(true);
    expect(themeReason!.detail).toMatch(/hidden in Protected View/i);
    expect(themeReason!.detail).not.toContain('Asabhya');
    expect(themeReason!.detail).not.toContain('nudes');
  });

  it('masks held filenames in shared_image_hash without hiddenDetail and restores them after release', () => {
    const msgs: Message[] = [
      makeMsg(
        'ih-1',
        'acc-ih-1',
        '2027-01-02T12:00:00Z',
        'I will leak your private photo now.',
        ['real-ih-1']
      ),
      makeMsg(
        'ih-2',
        'acc-ih-2',
        '2027-01-02T12:05:00Z',
        'Hello, check this file.',
        ['real-ih-2']
      ),
    ];
    const det = new Map(
      analyzeMessagesWithRules(msgs).map((r) => [r.messageId, r])
    );
    expect(det.get('ih-1')?.action).toBe('hold');
    expect(det.get('ih-2')?.action).toBe('allow');

    const realImageHashes = [
      {
        mediaId: 'real-ih-1',
        fileName: 'secret-victim-photo.jpg',
        dHash: '0123456789abcdef',
      },
      {
        mediaId: 'real-ih-2',
        fileName: 'public-sender-copy.jpg',
        dHash: '0123456789abcdee', // distance 1
      },
    ];

    // One side held (Protected View)
    const heldLinks = computeAccountLinks(msgs, [], det, new Set(), {
      realImageHashes,
    });
    expect(heldLinks).toHaveLength(1);
    const heldReason = heldLinks[0]!.reasons.find(
      (r) => r.type === 'shared_image_hash'
    );
    expect(heldReason).toBeDefined();
    expect(heldReason!.isHidden).toBe(true);
    expect(heldReason!.hiddenDetail).toBeUndefined();
    expect(heldReason!.label).toBe('Near-identical image fingerprint');
    expect(heldReason!.detail).toContain('Held image (Protected View)');
    expect(heldReason!.detail).toContain('public-sender-copy.jpg');
    expect(heldReason!.detail).toContain('dHash distance 1 of 64');
    expect(heldReason!.detail).not.toContain('secret-victim-photo.jpg');
    expect(heldReason!.mediaIds).toEqual(['real-ih-1', 'real-ih-2']);
    expect(heldReason!.messageIds).toEqual(['ih-1', 'ih-2']);
    expect(heldLinks[0]!.strength).toBe('moderate');

    // Released (Normal View) restores the original filename
    const releasedLinks = computeAccountLinks(
      msgs,
      [],
      det,
      new Set(['ih-1']),
      { realImageHashes }
    );
    const releasedReason = releasedLinks[0]!.reasons.find(
      (r) => r.type === 'shared_image_hash'
    );
    expect(releasedReason!.isHidden).toBe(false);
    expect(releasedReason!.hiddenDetail).toBeUndefined();
    expect(releasedReason!.detail).toBe(
      'secret-victim-photo.jpg and public-sender-copy.jpg (dHash distance 1 of 64).'
    );
    expect(releasedLinks[0]!.strength).toBe('moderate');
  });

  it('masks both sides when both are held, handles multiple linked image records, and handles missing filenames safely', () => {
    const msgs: Message[] = [
      makeMsg(
        'mh-1',
        'acc-mh-1',
        '2027-01-02T13:00:00Z',
        'I will leak your private photo now.',
        ['img-held-a']
      ),
      makeMsg(
        'mh-1-ok',
        'acc-mh-1',
        '2027-01-02T13:01:00Z',
        'Normal attached file.',
        ['img-open-a']
      ),
      makeMsg(
        'mh-2',
        'acc-mh-2',
        '2027-01-02T13:02:00Z',
        'Everyone in the group will see your edited pic.',
        ['img-held-b']
      ),
      makeMsg(
        'mh-2-ok',
        'acc-mh-2',
        '2027-01-02T13:03:00Z',
        'Another normal attached file.',
        ['img-open-b']
      ),
    ];
    const det = new Map(
      analyzeMessagesWithRules(msgs).map((r) => [r.messageId, r])
    );
    expect(det.get('mh-1')?.action).toBe('hold');
    expect(det.get('mh-2')?.action).toBe('hold');
    expect(det.get('mh-1-ok')?.action).toBe('allow');
    expect(det.get('mh-2-ok')?.action).toBe('allow');

    const links = computeAccountLinks(msgs, [], det, new Set(), {
      realImageHashes: [
        {
          mediaId: 'img-held-a',
          fileName: 'private-name-alpha.png',
          dHash: 'aaaaaaaaaaaaaaaa',
        },
        {
          mediaId: 'img-held-b',
          fileName: 'private-name-beta.png',
          dHash: 'aaaaaaaaaaaaaaaa', // distance 0
        },
        {
          mediaId: 'img-open-a',
          fileName: '   ',
          dHash: '0000000000000000',
        },
        {
          mediaId: 'img-open-b',
          fileName: undefined as unknown as string,
          dHash: '0000000000000001', // distance 1
        },
      ],
    });

    expect(links).toHaveLength(1);
    const imgReasons = links[0]!.reasons.filter(
      (r) => r.type === 'shared_image_hash'
    );
    expect(imgReasons).toHaveLength(2);

    const heldPair = imgReasons.find((r) =>
      r.mediaIds.includes('img-held-a')
    )!;
    expect(heldPair.isHidden).toBe(true);
    expect(heldPair.hiddenDetail).toBeUndefined();
    expect(heldPair.detail).not.toContain('private-name-alpha.png');
    expect(heldPair.detail).not.toContain('private-name-beta.png');
    expect(heldPair.detail).toContain(
      'Held image (Protected View) and Held image (Protected View)'
    );

    const openMissingPair = imgReasons.find((r) =>
      r.mediaIds.includes('img-open-a')
    )!;
    expect(openMissingPair.isHidden).toBe(false);
    expect(openMissingPair.detail).toBe(
      'Unnamed image and Unnamed image (dHash distance 1 of 64).'
    );
  });

  it('masks held placeholder filenames in shared_image_placeholder without exposing mediaId or filename', () => {
    const msgs: Message[] = [
      makeMsg(
        'ph-1',
        'acc-ph-1',
        '2027-01-02T14:00:00Z',
        'I will leak your private photo now.',
        ['sensitive-media-id-99']
      ),
      makeMsg(
        'ph-2',
        'acc-ph-2',
        '2027-01-02T14:02:00Z',
        'Okay fine.',
        ['sensitive-media-id-99']
      ),
    ];
    const media: MediaItem[] = [
      {
        id: 'sensitive-media-id-99',
        fileName: 'secret-placeholder-name.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 1000,
        width: 100,
        height: 100,
        placeholderLabel: 'Placeholder',
        description: '',
        createdAt: '2027-01-02T14:00:00Z',
        sha256: null,
        perceptualHash: null,
        manipulationResult: null,
        isSimulated: true,
      },
    ];
    const det = new Map(
      analyzeMessagesWithRules(msgs).map((r) => [r.messageId, r])
    );

    const heldLinks = computeAccountLinks(msgs, media, det, new Set());
    const heldReason = heldLinks[0]!.reasons.find(
      (r) => r.type === 'shared_image_placeholder'
    )!;
    expect(heldReason.isHidden).toBe(true);
    expect(heldReason.hiddenDetail).toBeUndefined();
    expect(heldReason.detail).not.toContain('secret-placeholder-name.jpg');
    expect(heldReason.detail).not.toContain('sensitive-media-id-99');
    expect(heldReason.detail).toContain('Held image (Protected View)');
    expect(heldReason.isSimulated).toBe(true);

    const releasedLinks = computeAccountLinks(
      msgs,
      media,
      det,
      new Set(['ph-1'])
    );
    const releasedReason = releasedLinks[0]!.reasons.find(
      (r) => r.type === 'shared_image_placeholder'
    )!;
    expect(releasedReason.isHidden).toBe(false);
    expect(releasedReason.detail).toContain('secret-placeholder-name.jpg');
  });

  it('fails closed when the same mediaId is referenced by both a held and a non-held message on one account', () => {
    const msgs: Message[] = [
      makeMsg(
        'fc-1-ok',
        'acc-fc-1',
        '2027-01-02T15:00:00Z',
        'See this file.',
        ['shared-m-a']
      ),
      makeMsg(
        'fc-1-held',
        'acc-fc-1',
        '2027-01-02T15:01:00Z',
        'I will leak your private photo now.',
        ['shared-m-a']
      ),
      makeMsg(
        'fc-2-ok',
        'acc-fc-2',
        '2027-01-02T15:02:00Z',
        'Check my upload.',
        ['shared-m-b']
      ),
    ];
    const det = new Map(
      analyzeMessagesWithRules(msgs).map((r) => [r.messageId, r])
    );

    const links = computeAccountLinks(msgs, [], det, new Set(), {
      realImageHashes: [
        {
          mediaId: 'shared-m-a',
          fileName: 'fail-closed-secret.png',
          dHash: '1234123412341234',
        },
        {
          mediaId: 'shared-m-b',
          fileName: 'other-normal.png',
          dHash: '1234123412341234',
        },
      ],
    });
    const reason = links[0]!.reasons.find(
      (r) => r.type === 'shared_image_hash'
    )!;
    expect(reason.isHidden).toBe(true);
    expect(reason.detail).not.toContain('fail-closed-secret.png');
    expect(reason.detail).toContain('other-normal.png');
  });
});
