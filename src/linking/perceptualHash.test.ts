import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  IMAGE_DECODE_TIMEOUT_MS,
  ImageSafetyError,
  MAX_IMAGE_BYTES,
  type ImageSafetyWorkerRequest,
  type ImageSafetyWorkerResponse,
} from '../utils/imageSafety';
import {
  computeBlobDHash,
  computeDHashFromRGBA,
  hammingDistance,
} from './perceptualHash';

/** Minimal valid 16x16 PNG header bytes (signature + IHDR). */
function makeMinimalPngBytes(width = 16, height = 16): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(33));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0); // PNG signature
  // IHDR length = 13
  bytes.set([0x00, 0x00, 0x00, 0x0d], 8);
  // Chunk type "IHDR"
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  bytes[24] = 8; // bit depth
  bytes[25] = 2; // color type RGB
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
  const receivedRequests: ImageSafetyWorkerRequest[] = [];
  const fake = {
    onmessage: null as
      | ((event: MessageEvent<ImageSafetyWorkerResponse>) => void)
      | null,
    onerror: null as ((event: ErrorEvent) => void) | null,
    onmessageerror: null as ((event: MessageEvent) => void) | null,
    postMessage(request: ImageSafetyWorkerRequest) {
      receivedRequests.push(request);
      handler(request, fake);
    },
    terminate() {
      terminated.count += 1;
    },
  };
  return {
    worker: fake as unknown as Worker,
    terminated,
    receivedRequests,
  };
}

describe('computeBlobDHash (worker-backed perceptual hashing)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends validated PNG bytes to the worker with kind=dhash, returns the exact 16-hex hash, and terminates the worker', async () => {
    const expectedHash = computeDHashFromRGBA({
      data: new Uint8Array(16 * 16 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 7) % 256)),
      width: 16,
      height: 16,
    });

    const { worker, terminated, receivedRequests } = makeFakeWorker(
      (req, self) => {
        self.onmessage?.({
          data: {
            requestId: req.requestId,
            kind: 'dhash',
            ok: true,
            dHash: expectedHash,
            width: 16,
            height: 16,
            mimeType: req.mimeType,
          },
        } as MessageEvent<ImageSafetyWorkerResponse>);
      }
    );

    const pngBlob = new Blob([makeMinimalPngBytes(16, 16)], {
      type: 'image/png',
    });
    const hash = await computeBlobDHash(pngBlob, {
      workerFactory: () => worker,
    });

    expect(hash).toBe(expectedHash);
    expect(hammingDistance(hash, expectedHash)).toBe(0);
    expect(receivedRequests).toHaveLength(1);
    expect(receivedRequests[0]?.kind).toBe('dhash');
    expect(receivedRequests[0]?.mimeType).toBe('image/png');
    expect(terminated.count).toBe(1);
  });

  it('rejects empty, oversized, spoofed-format, and oversized-dimension images before spawning a worker', async () => {
    const workerFactory = vi.fn(() => makeFakeWorker(() => {}).worker);

    await expect(
      computeBlobDHash(new Blob([], { type: 'image/png' }), { workerFactory })
    ).rejects.toMatchObject({ code: 'unsupported_format' });

    const oversized = new Uint8Array(MAX_IMAGE_BYTES + 1);
    oversized.set(makeMinimalPngBytes(16, 16), 0);
    await expect(
      computeBlobDHash(new Blob([oversized], { type: 'image/png' }), {
        workerFactory,
      })
    ).rejects.toMatchObject({ code: 'unsupported_format' });

    const spoofed = new Blob(['not an image'], { type: 'image/png' });
    await expect(
      computeBlobDHash(spoofed, { workerFactory })
    ).rejects.toMatchObject({ code: 'unsupported_format' });

    const tooWide = new Blob([makeMinimalPngBytes(10_000, 16)], {
      type: 'image/png',
    });
    await expect(
      computeBlobDHash(tooWide, { workerFactory })
    ).rejects.toMatchObject({ code: 'oversized_dimensions' });

    expect(workerFactory).not.toHaveBeenCalled();
  });

  it('terminates the worker and rejects on crash, timeout, and malformed hash without falling back to main thread', async () => {
    const pngBlob = new Blob([makeMinimalPngBytes(16, 16)], {
      type: 'image/png',
    });

    // 1. Worker crash
    const crash = makeFakeWorker((_, self) => {
      self.onerror?.(new ErrorEvent('error'));
    });
    await expect(
      computeBlobDHash(pngBlob, { workerFactory: () => crash.worker })
    ).rejects.toMatchObject({ code: 'worker_failed' });
    expect(crash.terminated.count).toBe(1);

    // 2. Worker timeout
    const hang = makeFakeWorker(() => {
      // Intentionally never responds.
    });
    await expect(
      computeBlobDHash(pngBlob, {
        workerFactory: () => hang.worker,
        timeoutMs: Math.min(20, IMAGE_DECODE_TIMEOUT_MS),
      })
    ).rejects.toMatchObject({ code: 'worker_timeout' });
    expect(hang.terminated.count).toBe(1);

    // 3. Invalid non-hex hash returned by worker
    const badHash = makeFakeWorker((req, self) => {
      self.onmessage?.({
        data: {
          requestId: req.requestId,
          kind: 'dhash',
          ok: true,
          dHash: 'NOT-A-VALID-HASH',
          width: 16,
          height: 16,
          mimeType: req.mimeType,
        },
      } as MessageEvent<ImageSafetyWorkerResponse>);
    });
    await expect(
      computeBlobDHash(pngBlob, { workerFactory: () => badHash.worker })
    ).rejects.toMatchObject({ code: 'worker_failed' });
    expect(badHash.terminated.count).toBe(1);
  });

  it('falls back to main-thread decoding only when OffscreenCanvas is unavailable in the worker', async () => {
    const pngBlob = new Blob([makeMinimalPngBytes(16, 16)], {
      type: 'image/png',
    });
    const unavailable = makeFakeWorker((req, self) => {
      self.onmessage?.({
        data: {
          requestId: req.requestId,
          kind: 'dhash',
          ok: false,
          code: 'offscreen_canvas_unavailable',
          error: 'OffscreenCanvas unavailable.',
        },
      } as MessageEvent<ImageSafetyWorkerResponse>);
    });

    // In jsdom, createImageBitmap is unavailable so fallback rejects cleanly with decode_failed.
    let caught: unknown;
    try {
      await computeBlobDHash(pngBlob, {
        workerFactory: () => unavailable.worker,
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ImageSafetyError);
    expect((caught as ImageSafetyError).code).toBe('decode_failed');
    expect(unavailable.terminated.count).toBe(1);
  });
});
