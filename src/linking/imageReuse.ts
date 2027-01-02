import type { MessageDetectionResult } from '../detection/types';
import type { PersistedCaseState } from '../storage/evidenceDb';
import type { Incident, Message, ProvenanceLevel } from '../types/domain';
import {
  computeBlobDHash,
  hammingDistance,
  type BlobDHashOptions,
} from './perceptualHash';
import type { RealImageHashRecord } from './types';

/** Must stay aligned with `accountLinker.ts` default `maxDHashDistance`. */
export const DEFAULT_MAX_DHASH_DISTANCE = 10;

const DHASH_HEX_PATTERN = /^[0-9a-f]{16}$/;

export type AttachedMediaEntry =
  PersistedCaseState['attachedMediaHashes'][string];

export type ImageReuseKind =
  | 'exact_bytes'
  | 'identical_perceptual'
  | 'similar_perceptual';

export interface ImageReuseMatch {
  otherMediaId: string;
  otherFileName: string;
  otherIncidentId: string | null;
  otherIncidentTitle: string | null;
  otherProvenanceLevel: ProvenanceLevel;
  matchKind: ImageReuseKind;
  matchLabel: string;
  detail: string;
  hammingDistance: number | null;
  /** True when the matched image belongs to a held message still in Protected View. */
  isHiddenInProtectedView: boolean;
  sameCase: boolean;
}

export interface SafeDHashResult {
  perceptualHash: string | null;
  perceptualHashError: string | null;
}

export const IMAGE_REUSE_NON_PROOF_NOTE =
  'Image fingerprint matches are leads for review only. They do not prove shared identity, coordination, or malicious intent.';

/**
 * Computes a perceptual dHash via the existing worker-backed `computeBlobDHash()`
 * without ever failing image attachment or evidence storage on unsupported
 * formats, timeouts, or worker errors. Never logs raw image bytes or content.
 */
export async function tryComputeBlobDHash(
  blob: Blob,
  options?: BlobDHashOptions
): Promise<SafeDHashResult> {
  try {
    const hash = await computeBlobDHash(blob, options);
    if (!DHASH_HEX_PATTERN.test(hash)) {
      return {
        perceptualHash: null,
        perceptualHashError:
          'Perceptual fingerprint could not be validated; SHA-256 evidence record kept.',
      };
    }
    return {
      perceptualHash: hash,
      perceptualHashError: null,
    };
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    const message =
      code === 'worker_timeout'
        ? 'Perceptual fingerprinting timed out; SHA-256 evidence record kept.'
        : code === 'unsupported_format'
          ? 'Unsupported format or size for perceptual fingerprinting; SHA-256 kept if applicable.'
          : code === 'oversized_dimensions' || code === 'invalid_dimensions'
            ? 'Image dimensions exceeded safe perceptual fingerprinting limits.'
            : 'Perceptual fingerprinting unavailable in this environment; SHA-256 evidence record kept.';
    return {
      perceptualHash: null,
      perceptualHashError: message,
    };
  }
}

/**
 * Converts persisted encrypted image metadata into `RealImageHashRecord[]`
 * consumed by `computeAccountLinks()`. Unhashed entries and invalid hashes
 * are strictly excluded.
 */
export function toRealImageHashRecords(
  attachedMediaHashes: Record<string, AttachedMediaEntry>
): RealImageHashRecord[] {
  const out: RealImageHashRecord[] = [];
  for (const [mediaId, entry] of Object.entries(attachedMediaHashes)) {
    if (
      typeof entry.perceptualHash === 'string' &&
      DHASH_HEX_PATTERN.test(entry.perceptualHash)
    ) {
      out.push({
        mediaId,
        fileName: entry.fileName,
        dHash: entry.perceptualHash,
      });
    }
  }
  return out;
}

export interface FindImageReuseOptions {
  cases?: readonly Incident[];
  messages?: readonly Message[];
  detectionResults?: Map<string, MessageDetectionResult>;
  releasedMessageIds?: Set<string>;
  maxDistance?: number;
}

/**
 * Compares all real persisted images using exact SHA-256 first, then the
 * existing 64-bit dHash Hamming distance (`<= 10`). Strictly distinguishes:
 * - `exact_bytes`: identical SHA-256 file bytes
 * - `identical_perceptual`: different bytes, dHash distance 0 (resized/recompressed)
 * - `similar_perceptual`: different bytes, dHash distance 1..10 (similar, not proven identical)
 *
 * Preserves provenance and masks peer details when a matched image belongs
 * to a message held inside Protected View.
 */
export function buildImageReuseMap(
  attachedMediaHashes: Record<string, AttachedMediaEntry>,
  options: FindImageReuseOptions = {}
): Record<string, ImageReuseMatch[]> {
  const maxDistance = options.maxDistance ?? DEFAULT_MAX_DHASH_DISTANCE;
  const caseTitleById = new Map(
    (options.cases ?? []).map((c) => [c.id, c.title])
  );
  const messages = options.messages ?? [];
  const detectionResults = options.detectionResults;
  const releasedMessageIds = options.releasedMessageIds;

  const isMediaHeldInProtectedView = (mediaId: string): boolean => {
    if (!detectionResults) {
      return false;
    }
    return messages.some(
      (m) =>
        m.mediaIds.includes(mediaId) &&
        detectionResults.get(m.id)?.action === 'hold' &&
        !(releasedMessageIds?.has(m.id) ?? false)
    );
  };

  const entries = Object.entries(attachedMediaHashes).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0
  );
  const result: Record<string, ImageReuseMatch[]> = {};
  for (const [id] of entries) {
    result[id] = [];
  }

  for (let i = 0; i < entries.length; i++) {
    const [idA, a] = entries[i]!;
    for (let j = i + 1; j < entries.length; j++) {
      const [idB, b] = entries[j]!;

      const sameBytes =
        Boolean(a.sha256) && Boolean(b.sha256) && a.sha256 === b.sha256;
      const hashA =
        typeof a.perceptualHash === 'string' &&
        DHASH_HEX_PATTERN.test(a.perceptualHash)
          ? a.perceptualHash
          : null;
      const hashB =
        typeof b.perceptualHash === 'string' &&
        DHASH_HEX_PATTERN.test(b.perceptualHash)
          ? b.perceptualHash
          : null;
      const dist = hashA && hashB ? hammingDistance(hashA, hashB) : null;

      let matchKind: ImageReuseKind | null = null;
      let matchLabel = '';
      let baseDetail = '';

      if (sameBytes) {
        matchKind = 'exact_bytes';
        matchLabel = 'Exact file reuse (identical bytes)';
        baseDetail =
          dist !== null
            ? `Identical SHA-256 bytes (dHash distance ${dist} of 64).`
            : 'Identical SHA-256 bytes.';
      } else if (dist === 0) {
        matchKind = 'identical_perceptual';
        matchLabel = 'Visually identical image fingerprint';
        baseDetail =
          'Different file bytes (e.g. resized or recompressed), dHash distance 0 of 64.';
      } else if (dist !== null && dist <= maxDistance) {
        matchKind = 'similar_perceptual';
        matchLabel = 'Similar image fingerprint (not proven identical)';
        baseDetail = `Different file bytes with dHash distance ${dist} of 64 (within threshold ${maxDistance}).`;
      }

      if (!matchKind) {
        continue;
      }

      const sameCase =
        Boolean(a.incidentId) &&
        Boolean(b.incidentId) &&
        a.incidentId === b.incidentId;
      const heldA = isMediaHeldInProtectedView(idA);
      const heldB = isMediaHeldInProtectedView(idB);

      result[idA]!.push({
        otherMediaId: idB,
        otherFileName: heldB ? 'Held image (Protected View)' : b.fileName,
        otherIncidentId: b.incidentId ?? null,
        otherIncidentTitle: b.incidentId
          ? caseTitleById.get(b.incidentId) ?? b.incidentId
          : null,
        otherProvenanceLevel: b.provenanceLevel ?? 'USER_SUBMITTED',
        matchKind,
        matchLabel,
        detail: heldB
          ? `${matchLabel} with an image held in Protected View (${dist !== null ? `dHash distance ${dist} of 64` : 'exact bytes'}).`
          : `${baseDetail} (${b.fileName})`,
        hammingDistance: dist,
        isHiddenInProtectedView: heldB,
        sameCase,
      });

      result[idB]!.push({
        otherMediaId: idA,
        otherFileName: heldA ? 'Held image (Protected View)' : a.fileName,
        otherIncidentId: a.incidentId ?? null,
        otherIncidentTitle: a.incidentId
          ? caseTitleById.get(a.incidentId) ?? a.incidentId
          : null,
        otherProvenanceLevel: a.provenanceLevel ?? 'USER_SUBMITTED',
        matchKind,
        matchLabel,
        detail: heldA
          ? `${matchLabel} with an image held in Protected View (${dist !== null ? `dHash distance ${dist} of 64` : 'exact bytes'}).`
          : `${baseDetail} (${a.fileName})`,
        hammingDistance: dist,
        isHiddenInProtectedView: heldA,
        sameCase,
      });
    }
  }

  return result;
}
