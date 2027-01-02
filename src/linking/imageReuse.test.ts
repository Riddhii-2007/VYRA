import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MessageDetectionResult } from '../detection/types';
import type { Incident, Message } from '../types/domain';
import type {
  ImageSafetyWorkerRequest,
  ImageSafetyWorkerResponse,
} from '../utils/imageSafety';
import { computeAccountLinks } from './accountLinker';
import {
  buildImageReuseMap,
  DEFAULT_MAX_DHASH_DISTANCE,
  IMAGE_REUSE_NON_PROOF_NOTE,
  toRealImageHashRecords,
  tryComputeBlobDHash,
  type AttachedMediaEntry,
} from './imageReuse';
import { hammingDistance } from './perceptualHash';

/** Minimal valid 16x16 PNG header bytes (signature + IHDR). */
function makeMinimalPngBytes(width = 16, height = 16): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(33));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d], 8);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  bytes[24] = 8;
  bytes[25] = 2;
  return bytes;
}

function makeFakeWorker(
  handler: (
    request: ImageSafetyWorkerRequest,
    worker: {
      onmessage: ((event: MessageEvent<ImageSafetyWorkerResponse>) => void) | null;
      onerror: ((event: ErrorEvent) => void) | null;
      onmessageerror: ((event: MessageEvent) => void) | null;
    }
  ) => void
) {
  const terminated = { count: 0 };
  const fake = {
    onmessage: null as
      | ((event: MessageEvent<ImageSafetyWorkerResponse>) => void)
      | null,
    onerror: null as ((event: ErrorEvent) => void) | null,
    onmessageerror: null as ((event: MessageEvent) => void) | null,
    postMessage(request: ImageSafetyWorkerRequest) {
      handler(request, fake);
    },
    terminate() {
      terminated.count += 1;
    },
  };
  return {
    worker: fake as unknown as Worker,
    terminated,
  };
}

function makeEntry(
  overrides: Partial<AttachedMediaEntry> = {}
): AttachedMediaEntry {
  return {
    fileName: 'evidence.png',
    sizeBytes: 1024,
    sha256: 'a'.repeat(64),
    attachedAt: '2026-12-20T10:00:00+05:30',
    incidentId: 'case-1',
    provenanceLevel: 'USER_SUBMITTED',
    perceptualHash: '0123456789abcdef',
    perceptualHashError: null,
    ...overrides,
  };
}

function makeMsg(
  id: string,
  accountId: string,
  mediaIds: string[],
  claimedAt = '2026-12-20T10:05:00+05:30'
): Message {
  return {
    id,
    accountId,
    threadId: `thr-${accountId}`,
    direction: 'incoming',
    text: 'Check this attached file.',
    language: 'en',
    claimedAt,
    importedAt: claimedAt,
    mediaIds,
    replyToId: null,
    analysisStatus: 'not_analysed',
    triageAction: null,
    isSimulated: false,
    sourceLabel: 'Live (test bot)',
    provenanceLevel: 'IMPORTED_EXPORT',
  };
}

function makeDetectionResult(
  messageId: string,
  action: 'allow' | 'warn' | 'hold'
): MessageDetectionResult {
  return {
    messageId,
    action,
    category: action === 'hold' ? 'threat' : 'none',
    reason: 'Test result',
    source: 'rule_based',
    sourceLabel: 'Rule-based',
    inferenceMs: 1,
    matchedRules: [],
    privateDetailKinds: [],
    afterRefusal: false,
    sweetTalkEscalation: false,
  };
}

describe('imageReuse (P-A1)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('creates a first-time 16-hex perceptual fingerprint via the worker wrapper', async () => {
    const { worker, terminated } = makeFakeWorker((req, self) => {
      self.onmessage?.({
        data: {
          requestId: req.requestId,
          kind: 'dhash',
          ok: true,
          dHash: '0f1e2d3c4b5a6978',
          width: 16,
          height: 16,
          mimeType: req.mimeType,
        },
      } as MessageEvent<ImageSafetyWorkerResponse>);
    });

    const result = await tryComputeBlobDHash(
      new Blob([makeMinimalPngBytes()], { type: 'image/png' }),
      { workerFactory: () => worker }
    );

    expect(result).toEqual({
      perceptualHash: '0f1e2d3c4b5a6978',
      perceptualHashError: null,
    });
    expect(terminated.count).toBe(1);
  });

  it('handles invalid images, worker failures, malformed hashes, and timeouts without throwing', async () => {
    const workerFactory = vi.fn(() => makeFakeWorker(() => {}).worker);

    const invalid = await tryComputeBlobDHash(
      new Blob([new TextEncoder().encode('not-an-image-secret')], {
        type: 'image/png',
      }),
      { workerFactory }
    );
    expect(invalid.perceptualHash).toBeNull();
    expect(invalid.perceptualHashError).toContain('Unsupported format');
    expect(invalid.perceptualHashError).not.toContain('secret');
    expect(workerFactory).not.toHaveBeenCalled();

    const crashed = await tryComputeBlobDHash(
      new Blob([makeMinimalPngBytes()], { type: 'image/png' }),
      {
        workerFactory: () =>
          makeFakeWorker((_req, self) => {
            self.onerror?.(new Event('error') as ErrorEvent);
          }).worker,
      }
    );
    expect(crashed.perceptualHash).toBeNull();
    expect(crashed.perceptualHashError).toContain('SHA-256');

    const badHash = await tryComputeBlobDHash(
      new Blob([makeMinimalPngBytes()], { type: 'image/png' }),
      {
        workerFactory: () =>
          makeFakeWorker((req, self) => {
            self.onmessage?.({
              data: {
                requestId: req.requestId,
                kind: 'dhash',
                ok: true,
                dHash: 'NOT-HEX',
                width: 16,
                height: 16,
                mimeType: req.mimeType,
              },
            } as MessageEvent<ImageSafetyWorkerResponse>);
          }).worker,
      }
    );
    expect(badHash.perceptualHash).toBeNull();
    expect(badHash.perceptualHashError).toContain('SHA-256');

    const timedOut = await tryComputeBlobDHash(
      new Blob([makeMinimalPngBytes()], { type: 'image/png' }),
      {
        timeoutMs: 15,
        workerFactory: () => makeFakeWorker(() => {}).worker,
      }
    );
    expect(timedOut.perceptualHash).toBeNull();
    expect(timedOut.perceptualHashError).toContain('timed out');
  });

  it('distinguishes exact byte reuse, duplicate imports, visually identical copies, similar images, and unrelated images', () => {
    const baseHash = '0000000000000000';
    const dist3Hash = '0000000000000007'; // 3 bits flipped (<= 10)
    const dist10Hash = '00000000000003ff'; // 10 bits flipped (boundary)
    const dist11Hash = '00000000000007ff'; // 11 bits flipped (> 10)

    expect(hammingDistance(baseHash, dist3Hash)).toBe(3);
    expect(hammingDistance(baseHash, dist10Hash)).toBe(10);
    expect(hammingDistance(baseHash, dist11Hash)).toBe(11);
    expect(DEFAULT_MAX_DHASH_DISTANCE).toBe(10);

    const cases: Incident[] = [
      {
        id: 'case-1',
        title: 'Primary incident',
        summary: '',
        status: 'open',
        accountIds: [],
        messageIds: [],
        mediaIds: [],
        openedAt: '2026-12-20T09:00:00+05:30',
        updatedAt: '2026-12-20T09:00:00+05:30',
        userNote: '',
        isSimulated: false,
      },
      {
        id: 'case-2',
        title: 'Second incident',
        summary: '',
        status: 'open',
        accountIds: [],
        messageIds: [],
        mediaIds: [],
        openedAt: '2026-12-21T09:00:00+05:30',
        updatedAt: '2026-12-21T09:00:00+05:30',
        userNote: '',
        isSimulated: false,
      },
    ];

    const attached: Record<string, AttachedMediaEntry> = {
      'real-media-1': makeEntry({
        fileName: 'original.png',
        sha256: '1'.repeat(64),
        perceptualHash: baseHash,
        incidentId: 'case-1',
        provenanceLevel: 'USER_SUBMITTED',
      }),
      'real-media-2': makeEntry({
        fileName: 'duplicate_import.png',
        sha256: '1'.repeat(64),
        perceptualHash: baseHash,
        incidentId: 'case-1',
        provenanceLevel: 'USER_SUBMITTED',
      }),
      'media-tg-1': makeEntry({
        fileName: 'recompressed_copy.jpg',
        sha256: '2'.repeat(64),
        perceptualHash: baseHash,
        incidentId: 'case-2',
        provenanceLevel: 'IMPORTED_EXPORT',
      }),
      'real-media-3': makeEntry({
        fileName: 'cropped_similar.png',
        sha256: '3'.repeat(64),
        perceptualHash: dist3Hash,
        incidentId: 'case-2',
        provenanceLevel: 'USER_SUBMITTED',
      }),
      'real-media-4': makeEntry({
        fileName: 'boundary_similar.png',
        sha256: '4'.repeat(64),
        perceptualHash: dist10Hash,
        incidentId: 'case-2',
        provenanceLevel: 'USER_SUBMITTED',
      }),
      'real-media-5': makeEntry({
        fileName: 'unrelated_photo.png',
        sha256: '5'.repeat(64),
        perceptualHash: 'ffffffffffffffff',
        incidentId: 'case-2',
        provenanceLevel: 'USER_SUBMITTED',
      }),
    };

    const reuseMap = buildImageReuseMap(attached, { cases });

    const origMatches = reuseMap['real-media-1']!;
    expect(origMatches.some((m) => m.otherMediaId === 'real-media-5')).toBe(false);

    const exact = origMatches.find((m) => m.otherMediaId === 'real-media-2');
    expect(exact).toMatchObject({
      matchKind: 'exact_bytes',
      matchLabel: 'Exact file reuse (identical bytes)',
      hammingDistance: 0,
      sameCase: true,
      otherProvenanceLevel: 'USER_SUBMITTED',
    });

    const identicalPerceptual = origMatches.find(
      (m) => m.otherMediaId === 'media-tg-1'
    );
    expect(identicalPerceptual).toMatchObject({
      matchKind: 'identical_perceptual',
      matchLabel: 'Visually identical image fingerprint',
      hammingDistance: 0,
      sameCase: false,
      otherIncidentTitle: 'Second incident',
      otherProvenanceLevel: 'IMPORTED_EXPORT',
    });

    const similar3 = origMatches.find((m) => m.otherMediaId === 'real-media-3');
    expect(similar3).toMatchObject({
      matchKind: 'similar_perceptual',
      matchLabel: 'Similar image fingerprint (not proven identical)',
      hammingDistance: 3,
      sameCase: false,
    });

    const similar10 = origMatches.find((m) => m.otherMediaId === 'real-media-4');
    expect(similar10?.matchKind).toBe('similar_perceptual');
    expect(similar10?.hammingDistance).toBe(10);

    expect(reuseMap['real-media-5']).toEqual([]);
    // Also verify exact boundary: dist11Hash (11 bits from baseHash) does not match baseHash.
    const boundaryOnly = buildImageReuseMap({
      base: makeEntry({
        fileName: 'base.png',
        sha256: 'a'.repeat(64),
        perceptualHash: baseHash,
      }),
      dist11: makeEntry({
        fileName: 'dist11.png',
        sha256: 'b'.repeat(64),
        perceptualHash: dist11Hash,
      }),
    });
    expect(boundaryOnly['base']).toEqual([]);
    expect(IMAGE_REUSE_NON_PROOF_NOTE).toContain('do not prove shared identity');
  });

  it('masks peer filename and details when a matched image is held in Protected View', () => {
    const attached: Record<string, AttachedMediaEntry> = {
      'media-tg-a': makeEntry({
        fileName: 'safe_copy.jpg',
        sha256: 'a'.repeat(64),
        perceptualHash: 'ffffffff00000000',
        provenanceLevel: 'IMPORTED_EXPORT',
      }),
      'media-tg-b': makeEntry({
        fileName: 'sensitive-victim-name.jpg',
        sha256: 'b'.repeat(64),
        perceptualHash: 'ffffffff00000001',
        provenanceLevel: 'IMPORTED_EXPORT',
      }),
    };

    const messages = [
      makeMsg('m-a', 'acc-a', ['media-tg-a']),
      makeMsg('m-b', 'acc-b', ['media-tg-b']),
    ];
    const detectionResults = new Map<string, MessageDetectionResult>([
      ['m-a', makeDetectionResult('m-a', 'allow')],
      ['m-b', makeDetectionResult('m-b', 'hold')],
    ]);

    const maskedMap = buildImageReuseMap(attached, {
      messages,
      detectionResults,
      releasedMessageIds: new Set(),
    });
    const matchFromA = maskedMap['media-tg-a']![0]!;
    expect(matchFromA.isHiddenInProtectedView).toBe(true);
    expect(matchFromA.otherFileName).toBe('Held image (Protected View)');
    expect(matchFromA.detail).not.toContain('sensitive-victim-name.jpg');
    expect(matchFromA.detail).toContain('Protected View');

    const unmaskedMap = buildImageReuseMap(attached, {
      messages,
      detectionResults,
      releasedMessageIds: new Set(['m-b']),
    });
    expect(unmaskedMap['media-tg-a']![0]!.isHiddenInProtectedView).toBe(false);
    expect(unmaskedMap['media-tg-a']![0]!.otherFileName).toBe(
      'sensitive-victim-name.jpg'
    );
  });

  it('feeds valid real image hashes into computeAccountLinks while excluding unhashed/invalid entries', () => {
    const attached: Record<string, AttachedMediaEntry> = {
      'media-tg-1': makeEntry({
        fileName: 'photo_acc_a.jpg',
        sha256: '1'.repeat(64),
        perceptualHash: '1234567890abcdef',
      }),
      'media-tg-2': makeEntry({
        fileName: 'photo_acc_b.jpg',
        sha256: '2'.repeat(64),
        perceptualHash: '1234567890abcdee', // distance 1
      }),
      'real-media-invalid': makeEntry({
        fileName: 'bad_hash.png',
        perceptualHash: 'not-a-valid-hash',
      }),
      'real-media-unhashed': makeEntry({
        fileName: 'no_dhash.png',
        perceptualHash: null,
        perceptualHashError: 'Perceptual fingerprinting unavailable.',
      }),
      'real-media-standalone': makeEntry({
        fileName: 'standalone_other_case.png',
        perceptualHash: '1234567890abcdef',
        incidentId: 'case-other',
      }),
    };

    const realImageHashes = toRealImageHashRecords(attached);
    expect(realImageHashes).toEqual([
      {
        mediaId: 'media-tg-1',
        fileName: 'photo_acc_a.jpg',
        dHash: '1234567890abcdef',
      },
      {
        mediaId: 'media-tg-2',
        fileName: 'photo_acc_b.jpg',
        dHash: '1234567890abcdee',
      },
      {
        mediaId: 'real-media-standalone',
        fileName: 'standalone_other_case.png',
        dHash: '1234567890abcdef',
      },
    ]);

    const messages = [
      makeMsg('m-1', 'acc-1', ['media-tg-1'], '2026-12-20T10:00:00+05:30'),
      makeMsg('m-2', 'acc-2', ['media-tg-2'], '2026-12-20T12:00:00+05:30'),
    ];
    const links = computeAccountLinks(
      messages,
      [],
      new Map(),
      new Set(),
      { realImageHashes }
    );

    expect(links).toHaveLength(1);
    expect(links[0]?.accountIds).toEqual(['acc-1', 'acc-2']);
    // Unflagged image match alone remains Weak (never proof or Strong).
    expect(links[0]?.strength).toBe('weak');
    expect(links[0]?.reasons).toEqual([
      expect.objectContaining({
        type: 'shared_image_hash',
        label: 'Near-identical image fingerprint',
        detail: 'photo_acc_a.jpg and photo_acc_b.jpg (dHash distance 1 of 64).',
        isSimulated: false,
      }),
    ]);
  });
});
