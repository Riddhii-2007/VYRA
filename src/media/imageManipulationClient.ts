import {
  buildManipulationAssessment,
  inspectContainerMetadata,
  type PixelAnalysisResult,
  type StoredManipulationCheck,
} from './imageForensics';
import {
  IMAGE_DECODE_TIMEOUT_MS,
  ImageSafetyError,
  MAX_IMAGE_BYTES,
  createImageSafetyWorker,
  detectImageMimeFromBytes,
  readImageDimensionsFromBytes,
  type ImageSafetyWorkerRequest,
  type ImageSafetyWorkerResponse,
  type SupportedImageMime,
} from '../utils/imageSafety';

export interface ManipulationCheckOptions {
  timeoutMs?: number;
  /** Optional worker factory for deterministic unit tests. */
  workerFactory?: () => Worker;
}

let nextForensicsRequestId = 1;

function runForensicsInWorker(
  worker: Worker,
  bytes: Uint8Array,
  mimeType: SupportedImageMime,
  timeoutMs: number
): Promise<PixelAnalysisResult> {
  const requestId = nextForensicsRequestId++;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const transferBuffer = copy.buffer;

  return new Promise<PixelAnalysisResult>((resolve, reject) => {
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

    const fail = (err: ImageSafetyError) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(err);
    };

    timerId = setTimeout(() => {
      fail(
        new ImageSafetyError(
          'worker_timeout',
          'Image manipulation check timed out and was stopped.'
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
            'Image forensics worker returned an invalid response.'
          )
        );
        return;
      }
      if (!data.ok) {
        fail(
          new ImageSafetyError(
            data.code ?? 'decode_failed',
            data.error || 'Image forensics check failed.'
          )
        );
        return;
      }
      if (data.kind !== 'forensics') {
        fail(
          new ImageSafetyError(
            'worker_failed',
            'Image forensics worker returned an unexpected response kind.'
          )
        );
        return;
      }
      if (!settled) {
        settled = true;
        cleanup();
        resolve(data.forensics);
      }
    };

    worker.onerror = () => {
      fail(
        new ImageSafetyError(
          'worker_failed',
          'Image forensics worker failed unexpectedly and was terminated.'
        )
      );
    };

    worker.onmessageerror = () => {
      fail(
        new ImageSafetyError(
          'worker_failed',
          'Image forensics worker encountered a message error.'
        )
      );
    };

    try {
      const request: ImageSafetyWorkerRequest = {
        requestId,
        kind: 'forensics',
        bytes: transferBuffer,
        mimeType,
      };
      worker.postMessage(request, [transferBuffer]);
    } catch {
      fail(
        new ImageSafetyError(
          'worker_failed',
          'Could not send image bytes to the forensics worker.'
        )
      );
    }
  });
}

/**
 * Safely runs on-device container-metadata + worker-backed pixel-consistency
 * heuristics on a user-selected JPEG, PNG, or WebP Blob.
 *
 * Never throws, never uploads bytes, and never blocks SHA-256 evidence storage.
 */
export async function tryAnalyseImageManipulation(
  blob: Blob,
  options?: ManipulationCheckOptions
): Promise<StoredManipulationCheck> {
  if (blob.size === 0 || blob.size > MAX_IMAGE_BYTES) {
    return buildManipulationAssessment({
      metadataSignals: [],
      unableReason:
        'Image is empty or exceeds the 5 MiB limit and could not be analysed.',
    });
  }

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await blob.arrayBuffer());
  } catch {
    return buildManipulationAssessment({
      metadataSignals: [],
      unableReason: 'Could not read image bytes for manipulation analysis.',
    });
  }

  if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) {
    return buildManipulationAssessment({
      metadataSignals: [],
      unableReason:
        'Image is empty or exceeds the 5 MiB limit and could not be analysed.',
    });
  }

  const detectedMime = detectImageMimeFromBytes(bytes);
  if (!detectedMime) {
    return buildManipulationAssessment({
      metadataSignals: [],
      unableReason:
        'Unsupported or corrupted file signature (only JPEG, PNG, and WebP are analysed).',
    });
  }

  try {
    readImageDimensionsFromBytes(bytes, detectedMime);
  } catch {
    return buildManipulationAssessment({
      metadataSignals: [],
      unableReason:
        'Image dimensions are malformed or exceed safe processing limits.',
    });
  }

  const metadataSignals = inspectContainerMetadata(bytes, detectedMime);
  const worker = createImageSafetyWorker(options?.workerFactory);

  if (!worker) {
    return buildManipulationAssessment({
      metadataSignals,
      pixelUnavailable: true,
    });
  }

  try {
    const pixelResult = await runForensicsInWorker(
      worker,
      bytes,
      detectedMime,
      options?.timeoutMs ?? IMAGE_DECODE_TIMEOUT_MS
    );
    return buildManipulationAssessment({
      metadataSignals,
      pixelResult,
    });
  } catch (err) {
    if (
      err instanceof ImageSafetyError &&
      err.code === 'offscreen_canvas_unavailable'
    ) {
      return buildManipulationAssessment({
        metadataSignals,
        pixelUnavailable: true,
      });
    }
    const reason =
      err instanceof ImageSafetyError && err.code === 'worker_timeout'
        ? 'Pixel manipulation check timed out; metadata-only result shown.'
        : 'Pixel manipulation check failed; metadata-only result shown.';
    return {
      ...buildManipulationAssessment({
        metadataSignals,
        pixelUnavailable: true,
      }),
      summary: reason,
    };
  }
}
