import { computeDHashFromRGBA } from '../linking/perceptualHash';
import { analyzeRgbaManipulationCues } from '../media/imageForensics';
import {
  ImageSafetyError,
  MAX_IMAGE_BYTES,
  detectImageMimeFromBytes,
  readImageDimensionsFromBytes,
  validateImageDimensions,
  type ImageSafetyWorkerRequest,
  type ImageSafetyWorkerResponse,
} from './imageSafety';

const workerSelf = self as unknown as {
  postMessage: (message: ImageSafetyWorkerResponse, transfer?: Transferable[]) => void;
};

function postWorkerResponse(
  response: ImageSafetyWorkerResponse,
  transfer: Transferable[] = []
) {
  workerSelf.postMessage(response, transfer);
}

self.onmessage = async (event: MessageEvent<ImageSafetyWorkerRequest>) => {
  const payload = event.data;
  if (
    !payload ||
    typeof payload.requestId !== 'number' ||
    !(payload.bytes instanceof ArrayBuffer)
  ) {
    return;
  }

  const { requestId, mimeType, kind } = payload;
  const bytes = new Uint8Array(payload.bytes);

  try {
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

    // Re-validate header dimensions inside the worker before decoding.
    readImageDimensionsFromBytes(bytes, mimeType);

    if (
      typeof createImageBitmap !== 'function' ||
      typeof OffscreenCanvas === 'undefined'
    ) {
      postWorkerResponse({
        requestId,
        kind: kind === 'dhash' || kind === 'forensics' ? kind : undefined,
        ok: false,
        code: 'offscreen_canvas_unavailable',
        error: 'OffscreenCanvas image decoding is unavailable in this worker.',
      });
      return;
    }

    const sourceBlob = new Blob([bytes], { type: mimeType });
    const bitmap = await createImageBitmap(sourceBlob);
    try {
      // Recheck actual decoded bitmap dimensions before allocating canvas memory.
      const { width, height } = validateImageDimensions(
        bitmap.width,
        bitmap.height
      );

      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new ImageSafetyError(
          'decode_failed',
          'Could not prepare offscreen image canvas.'
        );
      }
      ctx.drawImage(bitmap, 0, 0);

      if (kind === 'dhash') {
        const imageData = ctx.getImageData(0, 0, width, height);
        const dHash = computeDHashFromRGBA({
          data: imageData.data,
          width: imageData.width,
          height: imageData.height,
        });
        postWorkerResponse({
          requestId,
          kind: 'dhash',
          ok: true,
          dHash,
          width,
          height,
          mimeType,
        });
        return;
      }

      if (kind === 'forensics') {
        const imageData = ctx.getImageData(0, 0, width, height);
        const forensics = analyzeRgbaManipulationCues({
          data: imageData.data,
          width: imageData.width,
          height: imageData.height,
        });
        postWorkerResponse({
          requestId,
          kind: 'forensics',
          ok: true,
          forensics,
          width,
          height,
          mimeType,
        });
        return;
      }

      const outBlob = await canvas.convertToBlob({
        type: mimeType,
        quality: 0.92,
      });
      const encodedBytes = await outBlob.arrayBuffer();
      postWorkerResponse(
        {
          requestId,
          ok: true,
          encodedBytes,
          width,
          height,
          mimeType,
        },
        [encodedBytes]
      );
    } finally {
      bitmap.close?.();
    }
  } catch (err) {
    if (err instanceof ImageSafetyError) {
      postWorkerResponse({
        requestId,
        kind: kind === 'dhash' || kind === 'forensics' ? kind : undefined,
        ok: false,
        code: err.code,
        error: err.message,
      });
      return;
    }
    postWorkerResponse({
      requestId,
      kind: kind === 'dhash' || kind === 'forensics' ? kind : undefined,
      ok: false,
      code: 'decode_failed',
      error:
        kind === 'dhash'
          ? 'Could not decode image to compute perceptual hash.'
          : kind === 'forensics'
            ? 'Could not decode image for manipulation analysis.'
            : 'Could not decode image into a re-encoded preview.',
    });
  }
};
