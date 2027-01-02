import type { SupportedImageMime } from '../utils/imageSafety';

/**
 * On-device image manipulation & container-metadata heuristic checks (P-C).
 *
 * STRICT SEPARATION:
 * - Duplicate / perceptual reuse detection lives in `src/linking/imageReuse.ts`
 *   (SHA-256 + 64-bit dHash). Perceptual hashes are NOT deepfake detectors.
 * - Manipulation analysis here never claims an image is definitively real, fake,
 *   authentic, safe, or virus-free, and never invents calibrated probabilities.
 * - Container inspection never stores or returns raw EXIF strings, GPS data,
 *   author names, camera serials, or arbitrary metadata payloads.
 */

export type ManipulationVerdict =
  | 'potential_manipulation'
  | 'inconclusive'
  | 'unable_to_analyse';

export const MANIPULATION_VERDICT_LABELS: Record<ManipulationVerdict, string> = {
  potential_manipulation: 'Potential manipulation',
  inconclusive: 'Inconclusive',
  unable_to_analyse: 'Unable to analyse',
};

export type ForensicSignalCode =
  | 'metadata_ai_generator_marker'
  | 'metadata_editor_marker'
  | 'metadata_c2pa_marker'
  | 'pixel_block_variance_anomaly'
  | 'pixel_resolution_too_small'
  | 'pixel_analysis_unavailable'
  | 'metadata_stripped_or_none';

export const FORENSIC_SIGNAL_LABELS: Record<ForensicSignalCode, string> = {
  metadata_ai_generator_marker:
    'Container metadata mentions an AI image-generation tool',
  metadata_editor_marker:
    'Container metadata mentions an image-editing application',
  metadata_c2pa_marker:
    'Container contains a Content Credentials (C2PA) marker (not cryptographically verified here)',
  pixel_block_variance_anomaly:
    'Uneven local edge/noise consistency across image blocks (heuristic cue; can also occur in screenshots, memes, blur, or heavy compression)',
  pixel_resolution_too_small:
    'Image resolution is too small for block-consistency analysis',
  pixel_analysis_unavailable:
    'Pixel-level decoding was unavailable in this environment; metadata check only',
  metadata_stripped_or_none:
    'No editing or generator markers found in container metadata (absence proves nothing; messaging apps often strip metadata)',
};

export interface PixelConsistencyStats {
  blockSize: number;
  blockCount: number;
  medianEnergy: number;
  p95Energy: number;
  varianceRatio: number;
  outlierFraction: number;
}

/**
 * Compact, non-PII analysis record safe to persist inside the encrypted
 * Evidence Vault case state. Contains zero raw image bytes or raw EXIF text.
 */
export interface StoredManipulationCheck {
  verdict: ManipulationVerdict;
  method: 'metadata_and_pixel_heuristics' | 'metadata_only_heuristics' | 'none';
  summary: string;
  signals: ForensicSignalCode[];
  limitations: string;
  checkedAt: string;
  pixelStats: PixelConsistencyStats | null;
}

export interface ManipulationModelOption {
  modelId: string;
  architecture: string;
  license: string;
  approxSizeMb: string;
  status: 'not_integrated_requires_approval';
  limitations: string;
}

/**
 * Verified publicly documented ONNX options for future opt-in ML deepfake /
 * AI-image checking. None are bundled or auto-downloaded in P-C; unseen
 * generator evaluation and explicit approval are still required per AGENTS.md.
 */
export const MANIPULATION_MODEL_OPTIONS: readonly ManipulationModelOption[] =
  Object.freeze([
    {
      modelId: 'onnx-community/ai-image-detection-ONNX',
      architecture: 'ViT-Base (google/vit-base-patch16-224-in21k fine-tune)',
      license: 'Apache 2.0',
      approxSizeMb: '~343 MB full ONNX (~163 MB smaller variants)',
      status: 'not_integrated_requires_approval',
      limitations:
        'Large browser download; accuracy on unseen modern generators, Indian-context photos, and messaging-app recompression is unverified.',
    },
    {
      modelId: 'onnx-community/Deep-Fake-Detector-v2-Model-ONNX',
      architecture: 'ViT-Base fine-tune',
      license: 'Verify exact repository card before adoption',
      approxSizeMb: '~343 MB full ONNX',
      status: 'not_integrated_requires_approval',
      limitations:
        'Large browser download; face-manipulation performance across diverse skin tones, low light, and recompression is unverified.',
    },
  ]);

const DEFAULT_LIMITATIONS =
  'On-device heuristic check only (no deepfake ML model enabled). It cannot confirm splicing, face-swapping, or AI generation, and cannot prove an image is real or safe.';

const MAX_METADATA_SCAN_BYTES = 256 * 1024; // 256 KiB header scan cap

const AI_GENERATOR_MARKER_RE =
  /\b(stable[\s_-]*diffusion|midjourney|dall[·\s_-]*e|comfyui|automatic1111|adobe[\s_-]*firefly|invokeai|ideogram|leonardo\.ai)\b/i;

const EDITOR_MARKER_RE =
  /\b(adobe[\s_-]*photoshop|gimp\b|canva\b|affinity[\s_-]*photo|picsart|facetune|snapseed|paint\.net|photopea)\b/i;

const C2PA_MARKER_RE = /\b(c2pa|content\s*credentials)\b/i;

/**
 * Inspects container header metadata for fixed editing/AI marker codes only.
 * Never returns raw EXIF strings, GPS coordinates, serial numbers, or text.
 */
export function inspectContainerMetadata(
  bytes: Uint8Array,
  _mimeType: SupportedImageMime
): ForensicSignalCode[] {
  const limit = Math.min(bytes.byteLength, MAX_METADATA_SCAN_BYTES);
  if (limit === 0) {
    return ['metadata_stripped_or_none'];
  }

  // Decode printable ASCII/Latin-1 bytes for marker detection without storing raw strings.
  let text = '';
  for (let i = 0; i < limit; i++) {
    const b = bytes[i]!;
    if (b >= 0x20 && b <= 0x7e) {
      text += String.fromCharCode(b);
    } else {
      text += ' ';
    }
  }

  const signals: ForensicSignalCode[] = [];
  if (AI_GENERATOR_MARKER_RE.test(text)) {
    signals.push('metadata_ai_generator_marker');
  }
  if (EDITOR_MARKER_RE.test(text)) {
    signals.push('metadata_editor_marker');
  }
  if (C2PA_MARKER_RE.test(text)) {
    signals.push('metadata_c2pa_marker');
  }
  if (signals.length === 0) {
    signals.push('metadata_stripped_or_none');
  }
  return signals;
}

export interface PixelAnalysisResult {
  pixelStats: PixelConsistencyStats | null;
  pixelAnomaly: boolean;
  resolutionTooSmall: boolean;
}

/**
 * Measures spatial inconsistency in local Laplacian edge energy across image
 * blocks. Purely a heuristic cue: screenshots, bokeh, memes, and heavy
 * recompression can also cause uneven block variance.
 */
export function analyzeRgbaManipulationCues(img: {
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
}): PixelAnalysisResult {
  const { width, height, data } = img;
  if (width < 32 || height < 32) {
    return {
      pixelStats: null,
      pixelAnomaly: false,
      resolutionTooSmall: true,
    };
  }

  const blockSize = width >= 64 && height >= 64 ? 16 : 8;
  const cols = Math.floor(width / blockSize);
  const rows = Math.floor(height / blockSize);
  if (cols < 2 || rows < 2) {
    return {
      pixelStats: null,
      pixelAnomaly: false,
      resolutionTooSmall: true,
    };
  }

  const grayAt = (x: number, y: number): number => {
    const idx = (y * width + x) * 4;
    return (
      0.299 * (data[idx] ?? 0) +
      0.587 * (data[idx + 1] ?? 0) +
      0.114 * (data[idx + 2] ?? 0)
    );
  };

  const energies: number[] = [];
  for (let by = 0; by < rows; by++) {
    for (let bx = 0; bx < cols; bx++) {
      const startX = bx * blockSize;
      const startY = by * blockSize;
      let sum = 0;
      let sumSq = 0;
      let count = 0;

      for (let y = startY + 1; y < startY + blockSize - 1; y++) {
        for (let x = startX + 1; x < startX + blockSize - 1; x++) {
          const lap =
            grayAt(x - 1, y) +
            grayAt(x + 1, y) +
            grayAt(x, y - 1) +
            grayAt(x, y + 1) -
            4 * grayAt(x, y);
          sum += lap;
          sumSq += lap * lap;
          count += 1;
        }
      }

      if (count > 0) {
        const mean = sum / count;
        const variance = Math.max(0, sumSq / count - mean * mean);
        energies.push(variance);
      }
    }
  }

  if (energies.length < 4) {
    return {
      pixelStats: null,
      pixelAnomaly: false,
      resolutionTooSmall: true,
    };
  }

  energies.sort((a, b) => a - b);
  const medianEnergy = energies[Math.floor(energies.length * 0.5)]!;
  const p95Energy =
    energies[Math.min(energies.length - 1, Math.floor(energies.length * 0.95))]!;
  const baseline = Math.max(medianEnergy, 1);
  const varianceRatio = Math.round((p95Energy / baseline) * 100) / 100;
  const outlierCount = energies.filter((e) => e > baseline * 6).length;
  const outlierFraction =
    Math.round((outlierCount / energies.length) * 1000) / 1000;

  // Conservative heuristic threshold: flag only localized high-energy outlier
  // patches (1..25% of blocks) standing sharply above a smooth/consistent field.
  const pixelAnomaly =
    varianceRatio >= 12 &&
    outlierFraction >= 0.02 &&
    outlierFraction <= 0.3;

  return {
    pixelStats: {
      blockSize,
      blockCount: energies.length,
      medianEnergy: Math.round(medianEnergy * 100) / 100,
      p95Energy: Math.round(p95Energy * 100) / 100,
      varianceRatio,
      outlierFraction,
    },
    pixelAnomaly,
    resolutionTooSmall: false,
  };
}

export function buildManipulationAssessment(params: {
  metadataSignals: ForensicSignalCode[];
  pixelResult?: PixelAnalysisResult | null;
  pixelUnavailable?: boolean;
  checkedAt?: string;
  unableReason?: string;
}): StoredManipulationCheck {
  const checkedAt = params.checkedAt ?? new Date().toISOString();

  if (params.unableReason) {
    return {
      verdict: 'unable_to_analyse',
      method: 'none',
      summary: params.unableReason,
      signals: [],
      limitations: DEFAULT_LIMITATIONS,
      checkedAt,
      pixelStats: null,
    };
  }

  const signals = new Set<ForensicSignalCode>(params.metadataSignals);
  const hasAiMarker = signals.has('metadata_ai_generator_marker');
  const hasEditorMarker = signals.has('metadata_editor_marker');
  let pixelAnomaly = false;
  let pixelStats: PixelConsistencyStats | null = null;
  let method: StoredManipulationCheck['method'] = 'metadata_only_heuristics';

  if (params.pixelUnavailable) {
    signals.add('pixel_analysis_unavailable');
  } else if (params.pixelResult) {
    pixelStats = params.pixelResult.pixelStats;
    pixelAnomaly = params.pixelResult.pixelAnomaly;
    if (params.pixelResult.resolutionTooSmall) {
      signals.add('pixel_resolution_too_small');
    } else {
      method = 'metadata_and_pixel_heuristics';
    }
    if (pixelAnomaly) {
      signals.add('pixel_block_variance_anomaly');
    }
  }

  if (hasAiMarker) {
    return {
      verdict: 'potential_manipulation',
      method,
      summary:
        'Container metadata mentions an AI image-generation tool. Treat as a review cue only; metadata can be altered or stripped.',
      signals: Array.from(signals),
      limitations: DEFAULT_LIMITATIONS,
      checkedAt,
      pixelStats,
    };
  }

  if (hasEditorMarker && pixelAnomaly) {
    return {
      verdict: 'potential_manipulation',
      method,
      summary:
        'Both editing-software metadata and uneven local pixel consistency were detected. Treat as a review cue only.',
      signals: Array.from(signals),
      limitations: DEFAULT_LIMITATIONS,
      checkedAt,
      pixelStats,
    };
  }

  if (pixelAnomaly) {
    return {
      verdict: 'potential_manipulation',
      method,
      summary:
        'Localized edge/noise inconsistency was detected across image blocks. Treat as a review cue only; screenshots, blur, or compression can trigger this.',
      signals: Array.from(signals),
      limitations: DEFAULT_LIMITATIONS,
      checkedAt,
      pixelStats,
    };
  }

  return {
    verdict: 'inconclusive',
    method,
    summary: params.pixelUnavailable
      ? 'No strong AI-generator marker was found in metadata. Pixel-level analysis was unavailable in this environment, so manipulation cannot be ruled out.'
      : 'No strong heuristic editing or AI-generator signal was found. This does not prove the image is real, unaltered, or safe.',
    signals: Array.from(signals),
    limitations: DEFAULT_LIMITATIONS,
    checkedAt,
    pixelStats,
  };
}
