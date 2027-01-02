export type SupportedImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MiB strict cap
export const MAX_IMAGE_DIMENSION = 8192; // Max width or height in pixels
export const MAX_IMAGE_PIXELS = 40_000_000; // 40 megapixels strict cap
export const IMAGE_DECODE_TIMEOUT_MS = 10_000; // Bounded worker decode timeout

export const SUPPORTED_IMAGE_MIMES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export type ImageSafetyErrorCode =
  | 'unsupported_format'
  | 'invalid_dimensions'
  | 'malformed_header'
  | 'oversized_dimensions'
  | 'worker_timeout'
  | 'worker_failed'
  | 'offscreen_canvas_unavailable'
  | 'decode_failed';

export class ImageSafetyError extends Error {
  readonly code: ImageSafetyErrorCode;

  constructor(code: ImageSafetyErrorCode, message: string) {
    super(message);
    this.name = 'ImageSafetyError';
    this.code = code;
  }
}

export interface ImageDimensions {
  width: number;
  height: number;
}

import type { PixelAnalysisResult } from '../media/imageForensics';

export interface ImageSafetyWorkerRequest {
  requestId: number;
  kind?: 'reencode' | 'dhash' | 'forensics';
  bytes: ArrayBuffer;
  mimeType: SupportedImageMime;
}

export type ImageSafetyWorkerResponse =
  | {
      requestId: number;
      kind?: 'reencode';
      ok: true;
      encodedBytes: ArrayBuffer;
      width: number;
      height: number;
      mimeType: SupportedImageMime;
    }
  | {
      requestId: number;
      kind: 'dhash';
      ok: true;
      dHash: string;
      width: number;
      height: number;
      mimeType: SupportedImageMime;
    }
  | {
      requestId: number;
      kind: 'forensics';
      ok: true;
      forensics: PixelAnalysisResult;
      width: number;
      height: number;
      mimeType: SupportedImageMime;
    }
  | {
      requestId: number;
      kind?: 'reencode' | 'dhash' | 'forensics';
      ok: false;
      code: ImageSafetyErrorCode;
      error: string;
    };

export interface ReencodedImageResult {
  dataUrl: string;
  width: number;
  height: number;
  mimeType: SupportedImageMime;
}

export interface ReencodeImageOptions {
  timeoutMs?: number;
  /** Optional hook for testing worker timeout/error paths deterministically. */
  workerFactory?: () => Worker;
}

/**
 * Checks actual image file signature (magic bytes), never trusting file
 * extension or Content-Type headers alone.
 */
export function detectImageMimeFromBytes(
  bytes: Uint8Array
): SupportedImageMime | null {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50 // P
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * Enforces strict positive integer bounds, max side (8192 px), and max total
 * pixels (40 MP) to block decompression bombs before canvas allocation.
 */
export function validateImageDimensions(
  width: number,
  height: number
): ImageDimensions {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new ImageSafetyError(
      'invalid_dimensions',
      'Image dimensions are invalid or malformed.'
    );
  }
  if (width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
    throw new ImageSafetyError(
      'oversized_dimensions',
      `Image dimensions exceed the maximum allowed limit of ${MAX_IMAGE_DIMENSION} pixels per side.`
    );
  }
  if (width * height > MAX_IMAGE_PIXELS) {
    throw new ImageSafetyError(
      'oversized_dimensions',
      'Image total pixel count exceeds the maximum allowed limit of 40 megapixels.'
    );
  }
  return { width, height };
}

function readPngDimensions(bytes: Uint8Array): ImageDimensions {
  // 8-byte signature + 4-byte length + 4-byte "IHDR" + 4-byte width + 4-byte height
  if (bytes.byteLength < 24) {
    throw new ImageSafetyError(
      'malformed_header',
      'PNG image header is incomplete or malformed.'
    );
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ihdrLength = view.getUint32(8, false);
  const isIhdr =
    bytes[12] === 0x49 && // I
    bytes[13] === 0x48 && // H
    bytes[14] === 0x44 && // D
    bytes[15] === 0x52; // R
  if (ihdrLength !== 13 || !isIhdr) {
    throw new ImageSafetyError(
      'malformed_header',
      'PNG image is missing a valid IHDR dimension header.'
    );
  }
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  return validateImageDimensions(width, height);
}

const MAX_JPEG_SEGMENTS = 1024;

function isJpegSofMarker(marker: number): boolean {
  return (
    marker >= 0xc0 &&
    marker <= 0xcf &&
    marker !== 0xc4 && // DHT
    marker !== 0xc8 && // JPG reserved
    marker !== 0xcc // DAC
  );
}

function readJpegDimensions(bytes: Uint8Array): ImageDimensions {
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new ImageSafetyError(
      'malformed_header',
      'JPEG image header is incomplete or malformed.'
    );
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  let segments = 0;

  while (offset < bytes.byteLength && segments < MAX_JPEG_SEGMENTS) {
    if (bytes[offset] !== 0xff) {
      throw new ImageSafetyError(
        'malformed_header',
        'JPEG marker structure is malformed.'
      );
    }
    while (offset < bytes.byteLength && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.byteLength) {
      break;
    }
    const marker = bytes[offset];
    if (marker === undefined) {
      break;
    }
    offset += 1;

    // EOI or SOS encountered before any frame header.
    if (marker === 0xd9 || marker === 0xda) {
      break;
    }
    // Standalone markers without length field (TEM, RST0-RST7, SOI).
    if (
      marker === 0x01 ||
      marker === 0xd8 ||
      (marker >= 0xd0 && marker <= 0xd7)
    ) {
      continue;
    }

    if (offset + 2 > bytes.byteLength) {
      throw new ImageSafetyError(
        'malformed_header',
        'JPEG segment length is truncated.'
      );
    }
    const segLength = view.getUint16(offset, false);
    if (segLength < 2 || offset + segLength > bytes.byteLength) {
      throw new ImageSafetyError(
        'malformed_header',
        'JPEG segment length is invalid or truncated.'
      );
    }

    if (isJpegSofMarker(marker)) {
      if (segLength < 7) {
        throw new ImageSafetyError(
          'malformed_header',
          'JPEG frame header is too short to contain valid dimensions.'
        );
      }
      // SOF layout: [length:2][precision:1][height:2][width:2]
      const height = view.getUint16(offset + 3, false);
      const width = view.getUint16(offset + 5, false);
      return validateImageDimensions(width, height);
    }

    offset += segLength;
    segments += 1;
  }

  throw new ImageSafetyError(
    'malformed_header',
    'JPEG image is missing a valid frame dimension header.'
  );
}

function readFourCc(bytes: Uint8Array, offset: number): string {
  const b0 = bytes[offset];
  const b1 = bytes[offset + 1];
  const b2 = bytes[offset + 2];
  const b3 = bytes[offset + 3];
  if (
    b0 === undefined ||
    b1 === undefined ||
    b2 === undefined ||
    b3 === undefined
  ) {
    return '';
  }
  return String.fromCharCode(b0, b1, b2, b3);
}

function readUint24Le(bytes: Uint8Array, offset: number): number {
  const b0 = bytes[offset];
  const b1 = bytes[offset + 1];
  const b2 = bytes[offset + 2];
  if (b0 === undefined || b1 === undefined || b2 === undefined) {
    return -1;
  }
  return b0 | (b1 << 8) | (b2 << 16);
}

function readWebpDimensions(bytes: Uint8Array): ImageDimensions {
  if (bytes.byteLength < 20) {
    throw new ImageSafetyError(
      'malformed_header',
      'WebP image header is incomplete or malformed.'
    );
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (readFourCc(bytes, 0) !== 'RIFF' || readFourCc(bytes, 8) !== 'WEBP') {
    throw new ImageSafetyError(
      'malformed_header',
      'WebP RIFF container header is malformed.'
    );
  }
  const riffSize = view.getUint32(4, true);
  if (riffSize < 4 || riffSize + 8 > bytes.byteLength) {
    throw new ImageSafetyError(
      'malformed_header',
      'WebP RIFF payload length is invalid or truncated.'
    );
  }

  const chunkType = readFourCc(bytes, 12);
  const chunkSize = view.getUint32(16, true);
  const payloadStart = 20;
  if (payloadStart + chunkSize > bytes.byteLength) {
    throw new ImageSafetyError(
      'malformed_header',
      'WebP frame chunk is truncated.'
    );
  }

  if (chunkType === 'VP8X') {
    if (chunkSize < 10 || payloadStart + 10 > bytes.byteLength) {
      throw new ImageSafetyError(
        'malformed_header',
        'WebP VP8X header is incomplete.'
      );
    }
    const widthMinusOne = readUint24Le(bytes, payloadStart + 4);
    const heightMinusOne = readUint24Le(bytes, payloadStart + 7);
    if (widthMinusOne < 0 || heightMinusOne < 0) {
      throw new ImageSafetyError(
        'malformed_header',
        'WebP VP8X dimensions are malformed.'
      );
    }
    return validateImageDimensions(widthMinusOne + 1, heightMinusOne + 1);
  }

  if (chunkType === 'VP8 ') {
    if (chunkSize < 10 || payloadStart + 10 > bytes.byteLength) {
      throw new ImageSafetyError(
        'malformed_header',
        'WebP VP8 frame header is incomplete.'
      );
    }
    const hasStartCode =
      bytes[payloadStart + 3] === 0x9d &&
      bytes[payloadStart + 4] === 0x01 &&
      bytes[payloadStart + 5] === 0x2a;
    if (!hasStartCode) {
      throw new ImageSafetyError(
        'malformed_header',
        'WebP VP8 frame start code is invalid.'
      );
    }
    const width = view.getUint16(payloadStart + 6, true) & 0x3fff;
    const height = view.getUint16(payloadStart + 8, true) & 0x3fff;
    return validateImageDimensions(width, height);
  }

  if (chunkType === 'VP8L') {
    if (chunkSize < 5 || payloadStart + 5 > bytes.byteLength) {
      throw new ImageSafetyError(
        'malformed_header',
        'WebP VP8L header is incomplete.'
      );
    }
    if (bytes[payloadStart] !== 0x2f) {
      throw new ImageSafetyError(
        'malformed_header',
        'WebP VP8L signature byte is invalid.'
      );
    }
    const bits = view.getUint32(payloadStart + 1, true);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >>> 14) & 0x3fff) + 1;
    return validateImageDimensions(width, height);
  }

  throw new ImageSafetyError(
    'malformed_header',
    'WebP image is missing a valid VP8, VP8L, or VP8X frame header.'
  );
}

/**
 * Parses and validates JPEG, PNG, or WebP dimensions directly from header bytes
 * BEFORE calling any image decoder or allocating canvas memory.
 */
export function readImageDimensionsFromBytes(
  bytes: Uint8Array,
  mimeType: SupportedImageMime
): ImageDimensions {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) {
    throw new ImageSafetyError(
      'unsupported_format',
      'Image size is empty or exceeds the 5 MiB limit.'
    );
  }
  if (mimeType === 'image/png') {
    return readPngDimensions(bytes);
  }
  if (mimeType === 'image/jpeg') {
    return readJpegDimensions(bytes);
  }
  if (mimeType === 'image/webp') {
    return readWebpDimensions(bytes);
  }
  throw new ImageSafetyError(
    'unsupported_format',
    'Only JPEG, PNG, and WebP images are supported.'
  );
}

let nextWorkerRequestId = 1;

export function createImageSafetyWorker(
  workerFactory?: () => Worker
): Worker | null {
  if (workerFactory) {
    return workerFactory();
  }
  if (typeof Worker === 'undefined') {
    return null;
  }
  return new Worker(new URL('./imageSafety.worker.ts', import.meta.url), {
    type: 'module',
  });
}

function runInDedicatedWorker(
  worker: Worker,
  bytes: Uint8Array,
  mimeType: SupportedImageMime,
  timeoutMs: number
): Promise<ReencodedImageResult> {
  const requestId = nextWorkerRequestId++;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const transferBuffer = copy.buffer;

  return new Promise<ReencodedImageResult>((resolve, reject) => {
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

    const succeed = (result: ReencodedImageResult) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(result);
    };

    timerId = setTimeout(() => {
      fail(
        new ImageSafetyError(
          'worker_timeout',
          'Image decoding timed out and was stopped.'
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
            'Image decoding worker returned an invalid response.'
          )
        );
        return;
      }

      if (!data.ok) {
        const code: ImageSafetyErrorCode = data.code ?? 'decode_failed';
        const message =
          typeof data.error === 'string' && data.error.trim().length > 0
            ? data.error
            : 'Image decoding failed.';
        fail(new ImageSafetyError(code, message));
        return;
      }

      if (
        data.kind === 'dhash' ||
        data.kind === 'forensics' ||
        !(data.encodedBytes instanceof ArrayBuffer) ||
        data.encodedBytes.byteLength === 0
      ) {
        fail(
          new ImageSafetyError(
            'worker_failed',
            'Image decoding worker returned empty image data.'
          )
        );
        return;
      }

      let validDims: ImageDimensions;
      try {
        validDims = validateImageDimensions(data.width, data.height);
      } catch (err) {
        fail(
          err instanceof ImageSafetyError
            ? err
            : new ImageSafetyError(
                'invalid_dimensions',
                'Decoded image dimensions are invalid.'
              )
        );
        return;
      }

      const outBlob = new Blob([data.encodedBytes], { type: data.mimeType });
      blobToDataUrl(outBlob)
        .then((dataUrl) => {
          succeed({
            dataUrl,
            width: validDims.width,
            height: validDims.height,
            mimeType: data.mimeType,
          });
        })
        .catch(() => {
          fail(
            new ImageSafetyError(
              'decode_failed',
              'Could not convert re-encoded image preview.'
            )
          );
        });
    };

    worker.onerror = () => {
      fail(
        new ImageSafetyError(
          'worker_failed',
          'Image decoding worker failed unexpectedly and was terminated.'
        )
      );
    };

    worker.onmessageerror = () => {
      fail(
        new ImageSafetyError(
          'worker_failed',
          'Image decoding worker encountered a message error and was terminated.'
        )
      );
    };

    try {
      const request: ImageSafetyWorkerRequest = {
        requestId,
        bytes: transferBuffer,
        mimeType,
      };
      worker.postMessage(request, [transferBuffer]);
    } catch {
      fail(
        new ImageSafetyError(
          'worker_failed',
          'Could not send image bytes to the decoding worker.'
        )
      );
    }
  });
}

async function reencodeImageWithFallback(
  bytes: Uint8Array,
  mimeType: SupportedImageMime
): Promise<ReencodedImageResult> {
  if (
    typeof createImageBitmap !== 'function' ||
    typeof document === 'undefined'
  ) {
    throw new ImageSafetyError(
      'decode_failed',
      'Image decoding is not supported in this environment.'
    );
  }

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const sourceBlob = new Blob([copy], { type: mimeType });
  const bitmap = await createImageBitmap(sourceBlob);
  try {
    // Re-validate actual decoded bitmap dimensions before allocating canvas memory.
    const { width, height } = validateImageDimensions(
      bitmap.width,
      bitmap.height
    );

    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new ImageSafetyError(
          'decode_failed',
          'Could not prepare offscreen image canvas.'
        );
      }
      ctx.drawImage(bitmap, 0, 0);
      const outBlob = await canvas.convertToBlob({
        type: mimeType,
        quality: 0.92,
      });
      const dataUrl = await blobToDataUrl(outBlob);
      return { dataUrl, width, height, mimeType };
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new ImageSafetyError(
        'decode_failed',
        'Could not prepare image preview canvas.'
      );
    }
    ctx.drawImage(bitmap, 0, 0);
    const dataUrl = canvas.toDataURL(mimeType, 0.92);
    return { dataUrl, width, height, mimeType };
  } finally {
    bitmap.close?.();
  }
}

/**
 * Validates file signature and header dimensions BEFORE decoding, then decodes
 * and re-encodes inside a dedicated Web Worker with a bounded timeout so raw
 * untrusted bytes are never rendered directly in an <img> element.
 *
 * Falls back to main-thread decoding ONLY when Web Workers or OffscreenCanvas
 * are unavailable, never after a worker timeout or crash.
 */
export async function reencodeImageForPreview(
  bytes: Uint8Array,
  mimeType: SupportedImageMime,
  options?: ReencodeImageOptions
): Promise<ReencodedImageResult> {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) {
    throw new ImageSafetyError(
      'unsupported_format',
      'Image size is empty or exceeds the 5 MiB limit.'
    );
  }

  const detectedMime = detectImageMimeFromBytes(bytes);
  if (!detectedMime || detectedMime !== mimeType) {
    throw new ImageSafetyError(
      'unsupported_format',
      'File signature does not match the declared JPEG, PNG, or WebP format.'
    );
  }

  // Strictly validate header dimensions BEFORE starting worker or decoder.
  readImageDimensionsFromBytes(bytes, mimeType);

  const worker = createImageSafetyWorker(options?.workerFactory);
  if (!worker) {
    return reencodeImageWithFallback(bytes, mimeType);
  }

  try {
    return await runInDedicatedWorker(
      worker,
      bytes,
      mimeType,
      options?.timeoutMs ?? IMAGE_DECODE_TIMEOUT_MS
    );
  } catch (err) {
    // Only fall back when the browser lacks OffscreenCanvas/createImageBitmap in workers.
    // Never fall back after timeout, crash, or dimension/format rejection.
    if (
      err instanceof ImageSafetyError &&
      err.code === 'offscreen_canvas_unavailable'
    ) {
      return reencodeImageWithFallback(bytes, mimeType);
    }
    throw err;
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not convert re-encoded image preview.'));
      }
    };
    reader.onerror = () =>
      reject(new Error('Could not read re-encoded image preview.'));
    reader.readAsDataURL(blob);
  });
}
