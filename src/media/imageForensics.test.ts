import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ImageSafetyWorkerRequest,
  ImageSafetyWorkerResponse,
} from '../utils/imageSafety';
import {
  MANIPULATION_MODEL_OPTIONS,
  analyzeRgbaManipulationCues,
  buildManipulationAssessment,
  inspectContainerMetadata,
} from './imageForensics';
import { tryAnalyseImageManipulation } from './imageManipulationClient';

function makeMinimalPngWithText(extraText = ''): Uint8Array<ArrayBuffer> {
  const extra = new TextEncoder().encode(extraText);
  const bytes = new Uint8Array(new ArrayBuffer(33 + extra.byteLength));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d], 8);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, 128, false);
  view.setUint32(20, 128, false);
  bytes[24] = 8;
  bytes[25] = 2;
  bytes.set(extra, 33);
  return bytes;
}

function makeFakeForensicsWorker(
  handler: (
    req: ImageSafetyWorkerRequest,
    self: {
      onmessage: ((e: MessageEvent<ImageSafetyWorkerResponse>) => void) | null;
      onerror: ((e: ErrorEvent) => void) | null;
    }
  ) => void
) {
  const terminated = { count: 0 };
  const fake = {
    onmessage: null as
      | ((e: MessageEvent<ImageSafetyWorkerResponse>) => void)
      | null,
    onerror: null as ((e: ErrorEvent) => void) | null,
    onmessageerror: null as ((e: MessageEvent) => void) | null,
    postMessage(req: ImageSafetyWorkerRequest) {
      handler(req, fake);
    },
    terminate() {
      terminated.count += 1;
    },
  };
  return { worker: fake as unknown as Worker, terminated };
}

describe('imageForensics and imageManipulationClient (P-C)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('detects fixed AI/editor/C2PA metadata markers without storing raw EXIF, GPS, or author strings', () => {
    const aiPng = makeMinimalPngWithText(
      'Software: Stable Diffusion GPS: 17.3850,78.4867 Author: SecretName123'
    );
    const aiSignals = inspectContainerMetadata(aiPng, 'image/png');
    expect(aiSignals).toContain('metadata_ai_generator_marker');
    expect(JSON.stringify(aiSignals)).not.toContain('17.3850');
    expect(JSON.stringify(aiSignals)).not.toContain('SecretName123');

    const editorSignals = inspectContainerMetadata(
      makeMinimalPngWithText('Adobe Photoshop 25.0'),
      'image/png'
    );
    expect(editorSignals).toContain('metadata_editor_marker');

    const c2paSignals = inspectContainerMetadata(
      makeMinimalPngWithText('c2pa Content Credentials'),
      'image/png'
    );
    expect(c2paSignals).toContain('metadata_c2pa_marker');

    const cleanSignals = inspectContainerMetadata(
      makeMinimalPngWithText('ordinary bytes'),
      'image/png'
    );
    expect(cleanSignals).toEqual(['metadata_stripped_or_none']);
  });

  it('detects localized pixel inconsistency on spliced patch while keeping smooth and tiny images inconclusive', () => {
    // Tiny image (< 32x32)
    const tiny = analyzeRgbaManipulationCues({
      data: new Uint8Array(16 * 16 * 4).fill(128),
      width: 16,
      height: 16,
    });
    expect(tiny.resolutionTooSmall).toBe(true);
    expect(tiny.pixelAnomaly).toBe(false);

    // Uniform smooth image -> no anomaly -> inconclusive (never "real" or "safe")
    const smooth = analyzeRgbaManipulationCues({
      data: new Uint8Array(128 * 128 * 4).fill(120),
      width: 128,
      height: 128,
    });
    expect(smooth.resolutionTooSmall).toBe(false);
    expect(smooth.pixelAnomaly).toBe(false);
    const smoothAssessment = buildManipulationAssessment({
      metadataSignals: ['metadata_stripped_or_none'],
      pixelResult: smooth,
    });
    expect(smoothAssessment.verdict).toBe('inconclusive');
    expect(smoothAssessment.summary).not.toMatch(/\b(real|authentic|virus-free)\b(?!,|\s+or)/i);

    // Strong high-frequency spliced patch (4 blocks out of 64 = 6.25%) on smooth background
    const spliced = new Uint8Array(128 * 128 * 4).fill(120);
    for (let y = 16; y < 48; y++) {
      for (let x = 16; x < 48; x++) {
        const val = (x + y) % 2 === 0 ? 250 : 10;
        const idx = (y * 128 + x) * 4;
        spliced[idx] = val;
        spliced[idx + 1] = val;
        spliced[idx + 2] = val;
        spliced[idx + 3] = 255;
      }
    }
    const spliceRes = analyzeRgbaManipulationCues({
      data: spliced,
      width: 128,
      height: 128,
    });
    expect(spliceRes.pixelAnomaly).toBe(true);
    expect(spliceRes.pixelStats!.varianceRatio).toBeGreaterThanOrEqual(12);
    const spliceAssessment = buildManipulationAssessment({
      metadataSignals: ['metadata_stripped_or_none'],
      pixelResult: spliceRes,
    });
    expect(spliceAssessment.verdict).toBe('potential_manipulation');
    expect(spliceAssessment.signals).toContain('pixel_block_variance_anomaly');
    expect(spliceAssessment.limitations).toContain('cannot confirm splicing');
  });

  it('handles empty, corrupted, unsupported, worker failure, and timeout safely without throwing', async () => {
    const empty = await tryAnalyseImageManipulation(
      new Blob([], { type: 'image/png' })
    );
    expect(empty.verdict).toBe('unable_to_analyse');

    const badSig = await tryAnalyseImageManipulation(
      new Blob([new TextEncoder().encode('<svg>not-png</svg>')], {
        type: 'image/png',
      })
    );
    expect(badSig.verdict).toBe('unable_to_analyse');
    expect(badSig.summary).toContain('Unsupported or corrupted');

    // Valid PNG with AI marker + worker crash still reports metadata-only cue safely
    const { worker: crashWorker } = makeFakeForensicsWorker((_req, self) => {
      self.onerror?.(new Event('error') as ErrorEvent);
    });
    const afterCrash = await tryAnalyseImageManipulation(
      new Blob([makeMinimalPngWithText('Midjourney')], { type: 'image/png' }),
      { workerFactory: () => crashWorker }
    );
    expect(afterCrash.verdict).toBe('potential_manipulation');
    expect(afterCrash.signals).toContain('pixel_analysis_unavailable');

    // Valid clean PNG + worker timeout reports inconclusive metadata-only result safely
    const { worker: hangWorker, terminated } = makeFakeForensicsWorker(() => {});
    const afterTimeout = await tryAnalyseImageManipulation(
      new Blob([makeMinimalPngWithText('clean')], { type: 'image/png' }),
      { timeoutMs: 15, workerFactory: () => hangWorker }
    );
    expect(afterTimeout.verdict).toBe('inconclusive');
    expect(afterTimeout.summary).toContain('timed out');
    expect(terminated.count).toBe(1);

    // Model options are honestly marked not integrated
    expect(MANIPULATION_MODEL_OPTIONS.every((m) => m.status === 'not_integrated_requires_approval')).toBe(true);
  });
});
