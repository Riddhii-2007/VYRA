import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ImageSafetyError,
  MAX_IMAGE_DIMENSION,
  MAX_IMAGE_PIXELS,
  readImageDimensionsFromBytes,
  reencodeImageForPreview,
  validateImageDimensions,
  type ImageSafetyWorkerRequest,
  type ImageSafetyWorkerResponse,
} from './imageSafety';

function buildPngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false); // IHDR length
  bytes.set([0x49, 0x48, 0x44, 0x52], 12); // "IHDR"
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

function buildJpegWithSof(
  width: number,
  height: number,
  sofMarker = 0xc0
): Uint8Array {
  // SOI + APP0 (length 6) + SOF (length 11) + EOI
  const app0 = new Uint8Array([0xff, 0xe0, 0x00, 0x06, 0x4a, 0x46, 0x49, 0x46]);
  const sof = new Uint8Array(13);
  sof[0] = 0xff;
  sof[1] = sofMarker;
  const view = new DataView(sof.buffer);
  view.setUint16(2, 11, false); // segment length
  sof[4] = 8; // precision
  view.setUint16(5, height, false);
  view.setUint16(7, width, false);
  sof[9] = 1; // components

  const out = new Uint8Array(2 + app0.length + sof.length + 2);
  out.set([0xff, 0xd8], 0);
  out.set(app0, 2);
  out.set(sof, 2 + app0.length);
  out.set([0xff, 0xd9], out.length - 2);
  return out;
}

function buildWebpVp8(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(30);
  const view = new DataView(bytes.buffer);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  view.setUint32(4, bytes.length - 8, true);
  bytes.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  bytes.set([0x56, 0x50, 0x38, 0x20], 12); // "VP8 "
  view.setUint32(16, 10, true);
  // 3-byte frame tag + start code 9D 01 2A
  bytes.set([0x9d, 0x01, 0x2a], 23);
  view.setUint16(26, width & 0x3fff, true);
  view.setUint16(28, height & 0x3fff, true);
  return bytes;
}

function buildWebpVp8l(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(26);
  const view = new DataView(bytes.buffer);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  view.setUint32(4, bytes.length - 8, true);
  bytes.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  bytes.set([0x56, 0x50, 0x38, 0x4c], 12); // "VP8L"
  view.setUint32(16, 5, true);
  bytes[20] = 0x2f; // VP8L signature
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  view.setUint32(21, bits >>> 0, true);
  return bytes;
}

function buildWebpVp8x(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(30);
  const view = new DataView(bytes.buffer);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  view.setUint32(4, bytes.length - 8, true);
  bytes.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  bytes.set([0x56, 0x50, 0x38, 0x58], 12); // "VP8X"
  view.setUint32(16, 10, true);
  const wm1 = width - 1;
  const hm1 = height - 1;
  bytes[24] = wm1 & 0xff;
  bytes[25] = (wm1 >>> 8) & 0xff;
  bytes[26] = (wm1 >>> 16) & 0xff;
  bytes[27] = hm1 & 0xff;
  bytes[28] = (hm1 >>> 8) & 0xff;
  bytes[29] = (hm1 >>> 16) & 0xff;
  return bytes;
}

function createFakeWorker(
  behavior: (
    worker: Worker & { terminate: ReturnType<typeof vi.fn> },
    request: ImageSafetyWorkerRequest
  ) => void
) {
  const terminate = vi.fn();
  const worker = {
    onmessage: null as Worker['onmessage'],
    onerror: null as Worker['onerror'],
    onmessageerror: null as Worker['onmessageerror'],
    terminate,
    postMessage(data: ImageSafetyWorkerRequest) {
      behavior(worker, data);
    },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(() => true),
  } as unknown as Worker & { terminate: ReturnType<typeof vi.fn> };
  return worker;
}

describe('P0 image security hardening', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('dimension and total-pixel validation', () => {
    it('accepts valid JPEG (SOF0/SOF2), PNG, and WebP (VP8, VP8L, VP8X) headers including exact limits', () => {
      expect(
        readImageDimensionsFromBytes(buildJpegWithSof(640, 480, 0xc0), 'image/jpeg')
      ).toEqual({ width: 640, height: 480 });
      expect(
        readImageDimensionsFromBytes(buildJpegWithSof(1024, 768, 0xc2), 'image/jpeg')
      ).toEqual({ width: 1024, height: 768 });
      expect(
        readImageDimensionsFromBytes(buildPngHeader(1200, 900), 'image/png')
      ).toEqual({ width: 1200, height: 900 });
      expect(
        readImageDimensionsFromBytes(buildWebpVp8(800, 600), 'image/webp')
      ).toEqual({ width: 800, height: 600 });
      expect(
        readImageDimensionsFromBytes(buildWebpVp8l(320, 240), 'image/webp')
      ).toEqual({ width: 320, height: 240 });
      expect(
        readImageDimensionsFromBytes(buildWebpVp8x(1920, 1080), 'image/webp')
      ).toEqual({ width: 1920, height: 1080 });

      // Boundary: 8192 x 4882 = 39,993,344 px (within 8192 px and 40 MP)
      expect(validateImageDimensions(MAX_IMAGE_DIMENSION, 4882)).toEqual({
        width: MAX_IMAGE_DIMENSION,
        height: 4882,
      });
      // Exact 40 MP square-ish boundary: 8000 x 5000 = 40,000,000
      expect(validateImageDimensions(8000, 5000)).toEqual({
        width: 8000,
        height: 5000,
      });
      expect(8000 * 5000).toBe(MAX_IMAGE_PIXELS);
    });

    it('rejects oversized width or height (> 8192 px) BEFORE spawning a worker or decoder', async () => {
      const workerFactory = vi.fn(() => createFakeWorker(() => {}));
      const decodeSpy = vi.fn();
      vi.stubGlobal('createImageBitmap', decodeSpy);

      await expect(
        reencodeImageForPreview(
          buildPngHeader(MAX_IMAGE_DIMENSION + 1, 100),
          'image/png',
          { workerFactory }
        )
      ).rejects.toMatchObject({ code: 'oversized_dimensions' });

      await expect(
        reencodeImageForPreview(
          buildJpegWithSof(100, MAX_IMAGE_DIMENSION + 1),
          'image/jpeg',
          { workerFactory }
        )
      ).rejects.toMatchObject({ code: 'oversized_dimensions' });

      await expect(
        reencodeImageForPreview(
          buildWebpVp8x(MAX_IMAGE_DIMENSION + 10, 512),
          'image/webp',
          { workerFactory }
        )
      ).rejects.toMatchObject({ code: 'oversized_dimensions' });

      expect(workerFactory).not.toHaveBeenCalled();
      expect(decodeSpy).not.toHaveBeenCalled();
    });

    it('rejects excessive total pixels (> 40 MP) even when each side is <= 8192 px', async () => {
      const workerFactory = vi.fn(() => createFakeWorker(() => {}));

      // 8000 * 6000 = 48 MP > 40 MP
      await expect(
        reencodeImageForPreview(buildPngHeader(8000, 6000), 'image/png', {
          workerFactory,
        })
      ).rejects.toMatchObject({ code: 'oversized_dimensions' });

      // 6325 * 6325 = 40,005,625 px > 40 MP
      await expect(
        reencodeImageForPreview(buildJpegWithSof(6325, 6325), 'image/jpeg', {
          workerFactory,
        })
      ).rejects.toMatchObject({ code: 'oversized_dimensions' });

      expect(workerFactory).not.toHaveBeenCalled();
    });

    it('fails safely on malformed, truncated, or zero-dimension headers and MIME mismatches', async () => {
      // Zero dimensions
      expect(() =>
        readImageDimensionsFromBytes(buildPngHeader(0, 10), 'image/png')
      ).toThrow(ImageSafetyError);
      expect(() =>
        readImageDimensionsFromBytes(buildJpegWithSof(10, 0), 'image/jpeg')
      ).toThrow(ImageSafetyError);

      // Truncated PNG / bad chunk name
      expect(() =>
        readImageDimensionsFromBytes(
          new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
          'image/png'
        )
      ).toThrow(ImageSafetyError);
      const badIhdr = buildPngHeader(10, 10);
      badIhdr[12] = 0x58;
      expect(() => readImageDimensionsFromBytes(badIhdr, 'image/png')).toThrow(
        ImageSafetyError
      );

      // JPEG missing SOF (SOS immediately after SOI)
      expect(() =>
        readImageDimensionsFromBytes(
          new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02]),
          'image/jpeg'
        )
      ).toThrow(ImageSafetyError);

      // JPEG truncated SOF
      expect(() =>
        readImageDimensionsFromBytes(
          new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x04, 0x08, 0x00]),
          'image/jpeg'
        )
      ).toThrow(ImageSafetyError);

      // WebP invalid VP8 start code
      const badVp8 = buildWebpVp8(100, 100);
      badVp8[23] = 0x00;
      expect(() => readImageDimensionsFromBytes(badVp8, 'image/webp')).toThrow(
        ImageSafetyError
      );

      // WebP invalid VP8L signature
      const badVp8l = buildWebpVp8l(100, 100);
      badVp8l[20] = 0x00;
      expect(() => readImageDimensionsFromBytes(badVp8l, 'image/webp')).toThrow(
        ImageSafetyError
      );

      // WebP truncated RIFF length
      const truncWebp = buildWebpVp8x(100, 100);
      new DataView(truncWebp.buffer).setUint32(4, 9999, true);
      expect(() =>
        readImageDimensionsFromBytes(truncWebp, 'image/webp')
      ).toThrow(ImageSafetyError);

      // MIME mismatch rejected before decoding
      const workerFactory = vi.fn(() => createFakeWorker(() => {}));
      await expect(
        reencodeImageForPreview(buildPngHeader(64, 64), 'image/jpeg', {
          workerFactory,
        })
      ).rejects.toMatchObject({ code: 'unsupported_format' });
      expect(workerFactory).not.toHaveBeenCalled();
    });
  });

  describe('dedicated Web Worker orchestration', () => {
    it('decodes valid JPEG, PNG, and WebP via worker and terminates worker afterward', async () => {
      const cases: Array<{ bytes: Uint8Array; mime: 'image/jpeg' | 'image/png' | 'image/webp'; w: number; h: number }> = [
        { bytes: buildJpegWithSof(320, 200), mime: 'image/jpeg', w: 320, h: 200 },
        { bytes: buildPngHeader(120, 80), mime: 'image/png', w: 120, h: 80 },
        { bytes: buildWebpVp8l(64, 64), mime: 'image/webp', w: 64, h: 64 },
      ];

      for (const sample of cases) {
        const fakeWorker = createFakeWorker((w, req) => {
          const encoded = new Uint8Array([1, 2, 3, 4]).buffer;
          const resp: ImageSafetyWorkerResponse = {
            requestId: req.requestId,
            ok: true,
            encodedBytes: encoded,
            width: sample.w,
            height: sample.h,
            mimeType: req.mimeType,
          };
          w.onmessage?.({ data: resp } as MessageEvent<ImageSafetyWorkerResponse>);
        });

        const result = await reencodeImageForPreview(sample.bytes, sample.mime, {
          workerFactory: () => fakeWorker,
        });

        expect(result.width).toBe(sample.w);
        expect(result.height).toBe(sample.h);
        expect(result.mimeType).toBe(sample.mime);
        expect(result.dataUrl.startsWith(`data:${sample.mime};base64,`)).toBe(
          true
        );
        expect(fakeWorker.terminate).toHaveBeenCalledTimes(1);
      }
    });

    it('rejects oversized decoded dimensions returned by the worker and terminates it', async () => {
      const fakeWorker = createFakeWorker((w, req) => {
        const resp: ImageSafetyWorkerResponse = {
          requestId: req.requestId,
          ok: true,
          encodedBytes: new Uint8Array([1, 2, 3]).buffer,
          width: MAX_IMAGE_DIMENSION + 1,
          height: 100,
          mimeType: req.mimeType,
        };
        w.onmessage?.({ data: resp } as MessageEvent<ImageSafetyWorkerResponse>);
      });

      await expect(
        reencodeImageForPreview(buildPngHeader(64, 64), 'image/png', {
          workerFactory: () => fakeWorker,
        })
      ).rejects.toMatchObject({ code: 'oversized_dimensions' });
      expect(fakeWorker.terminate).toHaveBeenCalledTimes(1);
    });

    it('terminates timed-out workers and does not fall back to main-thread decoding', async () => {
      vi.useFakeTimers();
      const decodeSpy = vi.fn();
      vi.stubGlobal('createImageBitmap', decodeSpy);
      const fakeWorker = createFakeWorker(() => {
        // Deliberately never responds.
      });

      const promise = reencodeImageForPreview(
        buildPngHeader(100, 100),
        'image/png',
        { workerFactory: () => fakeWorker, timeoutMs: 250 }
      );
      const expectation = expect(promise).rejects.toMatchObject({
        code: 'worker_timeout',
      });

      await vi.advanceTimersByTimeAsync(260);
      await expectation;
      expect(fakeWorker.terminate).toHaveBeenCalledTimes(1);
      expect(decodeSpy).not.toHaveBeenCalled();
    });

    it('terminates crashed/failed workers without falling back to main-thread decoding', async () => {
      const decodeSpy = vi.fn();
      vi.stubGlobal('createImageBitmap', decodeSpy);
      const fakeWorker = createFakeWorker((w) => {
        w.onerror?.({ message: 'boom' } as ErrorEvent);
      });

      await expect(
        reencodeImageForPreview(buildJpegWithSof(100, 100), 'image/jpeg', {
          workerFactory: () => fakeWorker,
        })
      ).rejects.toMatchObject({ code: 'worker_failed' });
      expect(fakeWorker.terminate).toHaveBeenCalledTimes(1);
      expect(decodeSpy).not.toHaveBeenCalled();
    });
  });

  describe('safe fallback limits and ImageBitmap cleanup', () => {
    it('rechecks decoded bitmap dimensions before canvas allocation and closes ImageBitmap on failure', async () => {
      const closeSpy = vi.fn();
      const createElementSpy = vi.spyOn(document, 'createElement');

      vi.stubGlobal('Worker', undefined);
      vi.stubGlobal('OffscreenCanvas', undefined);
      vi.stubGlobal('createImageBitmap', async () => ({
        width: 9000,
        height: 100,
        close: closeSpy,
      }));

      await expect(
        reencodeImageForPreview(buildPngHeader(100, 100), 'image/png')
      ).rejects.toMatchObject({ code: 'oversized_dimensions' });

      expect(closeSpy).toHaveBeenCalledTimes(1);
      expect(createElementSpy).not.toHaveBeenCalledWith('canvas');
    });

    it('closes ImageBitmap after successful fallback re-encoding', async () => {
      const closeSpy = vi.fn();
      const drawImageSpy = vi.fn();
      const fakeCtx = { drawImage: drawImageSpy };
      const realCreateElement = document.createElement.bind(document);

      vi.spyOn(document, 'createElement').mockImplementation((tagName) => {
        if (tagName === 'canvas') {
          return {
            width: 0,
            height: 0,
            getContext: () => fakeCtx,
            toDataURL: () => 'data:image/png;base64,AAAA',
          } as unknown as HTMLCanvasElement;
        }
        return realCreateElement(tagName);
      });

      vi.stubGlobal('Worker', undefined);
      vi.stubGlobal('OffscreenCanvas', undefined);
      vi.stubGlobal('createImageBitmap', async () => ({
        width: 120,
        height: 80,
        close: closeSpy,
      }));

      const result = await reencodeImageForPreview(
        buildPngHeader(120, 80),
        'image/png'
      );

      expect(result).toEqual({
        dataUrl: 'data:image/png;base64,AAAA',
        width: 120,
        height: 80,
        mimeType: 'image/png',
      });
      expect(drawImageSpy).toHaveBeenCalledTimes(1);
      expect(closeSpy).toHaveBeenCalledTimes(1);
    });
  });
});
