import {
  IMAGE_DECODE_TIMEOUT_MS,
  ImageSafetyError,
  MAX_IMAGE_BYTES,
  createImageSafetyWorker,
  detectImageMimeFromBytes,
  readImageDimensionsFromBytes,
  validateImageDimensions,
  type ImageSafetyErrorCode,
  type ImageSafetyWorkerRequest,
  type ImageSafetyWorkerResponse,
  type SupportedImageMime,
} from '../utils/imageSafety';

/**
 * Pure TypeScript 64-bit difference hash (dHash) over RGBA pixel buffers.
 *
 * Uses bilinear resampling down to 9x8 grayscale and compares adjacent
 * horizontal pixels (8 bits per row x 8 rows = 64 bits = 16 hex chars).
 * Zero external dependencies and zero network calls.
 */

export interface RgbaImageBuffer {
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
}

function sampleGrayscale(
  img: RgbaImageBuffer,
  x: number,
  y: number
): number {
  const clampedX = Math.max(0, Math.min(img.width - 1, x));
  const clampedY = Math.max(0, Math.min(img.height - 1, y));
  const idx = (clampedY * img.width + clampedX) * 4;
  const r = img.data[idx] ?? 0;
  const g = img.data[idx + 1] ?? 0;
  const b = img.data[idx + 2] ?? 0;
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

export function resizeToGrayscaleGrid(
  img: RgbaImageBuffer,
  targetWidth: number,
  targetHeight: number
): Float32Array {
  const grid = new Float32Array(targetWidth * targetHeight);
  const scaleX = img.width / targetWidth;
  const scaleY = img.height / targetHeight;

  for (let ty = 0; ty < targetHeight; ty++) {
    const syStart = ty * scaleY;
    const syEnd = Math.min(img.height, (ty + 1) * scaleY);

    for (let tx = 0; tx < targetWidth; tx++) {
      const sxStart = tx * scaleX;
      const sxEnd = Math.min(img.width, (tx + 1) * scaleX);

      // Area average handles large downscales cleanly so resized copies match.
      const x0 = Math.floor(sxStart);
      const x1 = Math.max(x0, Math.ceil(sxEnd) - 1);
      const y0 = Math.floor(syStart);
      const y1 = Math.max(y0, Math.ceil(syEnd) - 1);

      let sum = 0;
      let count = 0;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          sum += sampleGrayscale(img, x, y);
          count += 1;
        }
      }
      grid[ty * targetWidth + tx] = count > 0 ? sum / count : 0;
    }
  }

  return grid;
}

export function computeDHashFromRGBA(img: RgbaImageBuffer): string {
  if (img.width <= 0 || img.height <= 0) {
    throw new Error('Image dimensions must be positive to compute dHash.');
  }
  const grid = resizeToGrayscaleGrid(img, 9, 8);
  let bits = '';
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const left = grid[row * 9 + col]!;
      const right = grid[row * 9 + col + 1]!;
      bits += left > right ? '1' : '0';
    }
  }

  let hex = '';
  for (let i = 0; i < 64; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex;
}

export function hammingDistance(hashA: string, hashB: string): number {
  if (hashA.length !== hashB.length) {
    throw new Error('Perceptual hashes must have equal length.');
  }
  let distance = 0;
  for (let i = 0; i < hashA.length; i++) {
    const xor = parseInt(hashA[i]!, 16) ^ parseInt(hashB[i]!, 16);
    distance +=
      ((xor >> 0) & 1) +
      ((xor >> 1) & 1) +
      ((xor >> 2) & 1) +
      ((xor >> 3) & 1);
  }
  return distance;
}

export interface BlobDHashOptions {
  timeoutMs?: number;
  /** Optional hook for testing worker timeout/error paths deterministically. */
  workerFactory?: () => Worker;
}

const DHASH_HEX_PATTERN = /^[0-9a-f]{16}$/;
let nextDHashRequestId = 1;

function runDHashInWorker(
  worker: Worker,
  bytes: Uint8Array,
  mimeType: SupportedImageMime,
  timeoutMs: number
): Promise<string> {
  const requestId = nextDHashRequestId++;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const transferBuffer = copy.buffer;

  return new Promise<string>((resolve, reject) => {
    let settled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
    };

    const fail = (error: ImageSafetyError) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(error);
    };

    const succeed = (dHash: string) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(dHash);
    };

    timerId = setTimeout(() => {
      fail(
        new ImageSafetyError(
          'worker_timeout',
          'Image hashing timed out and was stopped.'
        )
      );
    }, Math.max(1, timeoutMs));

    worker.onmessage = (event: MessageEvent<ImageSafetyWorkerResponse>) => {
      const data = event.data;
      if (
        !data ||
        typeof data !== 'object' ||
        data.requestId !== requestId ||
        typeof data.ok !== 'boolean'
      ) {
        fail(
          new ImageSafetyError(
            'worker_failed',
            'Image hashing worker returned an invalid response.'
          )
        );
        return;
      }

      if (!data.ok) {
        const code: ImageSafetyErrorCode = data.code ?? 'decode_failed';
        const message =
          typeof data.error === 'string' && data.error.trim().length > 0
            ? data.error
            : 'Image hashing failed.';
        fail(new ImageSafetyError(code, message));
        return;
      }

      if (data.kind !== 'dhash' || !DHASH_HEX_PATTERN.test(data.dHash)) {
        fail(
          new ImageSafetyError(
            'worker_failed',
            'Image hashing worker returned an invalid perceptual hash.'
          )
        );
        return;
      }

      succeed(data.dHash);
    };

    worker.onerror = () => {
      fail(
        new ImageSafetyError(
          'worker_failed',
          'Image hashing worker failed unexpectedly and was terminated.'
        )
      );
    };

    worker.onmessageerror = () => {
      fail(
        new ImageSafetyError(
          'worker_failed',
          'Image hashing worker encountered a message error and was terminated.'
        )
      );
    };

    try {
      const request: ImageSafetyWorkerRequest = {
        requestId,
        kind: 'dhash',
        bytes: transferBuffer,
        mimeType,
      };
      worker.postMessage(request, [transferBuffer]);
    } catch {
      fail(
        new ImageSafetyError(
          'worker_failed',
          'Could not send image bytes to the hashing worker.'
        )
      );
    }
  });
}

async function computeBlobDHashWithFallback(
  bytes: Uint8Array,
  mimeType: SupportedImageMime
): Promise<string> {
  if (
    typeof createImageBitmap !== 'function' ||
    typeof document === 'undefined'
  ) {
    throw new ImageSafetyError(
      'decode_failed',
      'Image decoding is unavailable in this environment.'
    );
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const bitmap = await createImageBitmap(new Blob([copy], { type: mimeType }));
  try {
    const { width, height } = validateImageDimensions(
      bitmap.width,
      bitmap.height
    );
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new ImageSafetyError(
        'decode_failed',
        'Canvas 2D context is unavailable.'
      );
    }
    ctx.drawImage(bitmap, 0, 0);
    const imageData = ctx.getImageData(0, 0, width, height);
    return computeDHashFromRGBA({
      data: imageData.data,
      width: imageData.width,
      height: imageData.height,
    });
  } finally {
    bitmap.close?.();
  }
}

/**
 * Browser helper for computing a dHash from a user-selected Blob/File inside
 * the dedicated image-safety Web Worker. Validates size, magic bytes, and
 * header dimensions before decoding, and never uploads bytes anywhere.
 *
 * Falls back to main-thread decoding ONLY when Web Workers or OffscreenCanvas
 * are unavailable, never after a worker timeout or crash.
 */
export async function computeBlobDHash(
  blob: Blob,
  options?: BlobDHashOptions
): Promise<string> {
  if (blob.size === 0 || blob.size > MAX_IMAGE_BYTES) {
    throw new ImageSafetyError(
      'unsupported_format',
      'Image size is empty or exceeds the 5 MiB limit.'
    );
  }

  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) {
    throw new ImageSafetyError(
      'unsupported_format',
      'Image size is empty or exceeds the 5 MiB limit.'
    );
  }

  const detectedMime = detectImageMimeFromBytes(bytes);
  if (!detectedMime) {
    throw new ImageSafetyError(
      'unsupported_format',
      'File signature is not a supported JPEG, PNG, or WebP image.'
    );
  }

  readImageDimensionsFromBytes(bytes, detectedMime);

  const worker = createImageSafetyWorker(options?.workerFactory);
  if (!worker) {
    return computeBlobDHashWithFallback(bytes, detectedMime);
  }

  try {
    return await runDHashInWorker(
      worker,
      bytes,
      detectedMime,
      options?.timeoutMs ?? IMAGE_DECODE_TIMEOUT_MS
    );
  } catch (err) {
    if (
      err instanceof ImageSafetyError &&
      err.code === 'offscreen_canvas_unavailable'
    ) {
      return computeBlobDHashWithFallback(bytes, detectedMime);
    }
    throw err;
  }
}
