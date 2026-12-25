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

/**
 * Browser helper for computing a dHash from a user-selected Blob/File.
 * Never uploads bytes anywhere.
 */
export async function computeBlobDHash(blob: Blob): Promise<string> {
  if (typeof createImageBitmap === 'undefined') {
    throw new Error('Image decoding is unavailable in this environment.');
  }
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable.');
    }
    ctx.drawImage(bitmap, 0, 0);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return computeDHashFromRGBA({
      data: imageData.data,
      width: imageData.width,
      height: imageData.height,
    });
  } finally {
    bitmap.close();
  }
}
