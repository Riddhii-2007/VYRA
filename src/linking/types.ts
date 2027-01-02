export type LinkStrength = 'weak' | 'moderate' | 'strong';

export type LinkSignalType =
  | 'shared_wording'
  | 'fuzzy_wording'
  | 'shared_threat_theme'
  | 'shared_image_hash'
  | 'shared_image_placeholder'
  | 'timing_burst';

export interface LinkReason {
  type: LinkSignalType;
  label: string;
  detail: string;
  /** Masked evidence quote kept hidden until user confirms revealing it. */
  hiddenDetail?: string;
  isHidden?: boolean;
  /** Theme identifier when type is 'shared_threat_theme'. */
  themeId?: string;
  /** Bounded similarity score (0..1) when type is 'fuzzy_wording'. */
  similarityScore?: number;
  messageIds: string[];
  mediaIds: string[];
  isSimulated: boolean;
}

/**
 * Structured link record designed for reuse by the Stage 8 Attack Graph.
 * Links are leads for review, never proof of shared ownership or coordination.
 */
export interface AccountLink {
  id: string;
  accountIds: [string, string];
  messageIds: string[];
  mediaIds: string[];
  reasons: LinkReason[];
  strength: LinkStrength;
  /** True if any contributing signal relies on a simulated placeholder. */
  isSimulated: boolean;
  /** True when the link has no real (non-placeholder) image hash match. */
  hasOnlySimulatedImage: boolean;
}

export interface RealImageHashRecord {
  mediaId: string;
  fileName: string;
  dHash: string;
}

export interface AccountLinkingOptions {
  /** Combined timing window in minutes (bursts + co-appearance). Default: 15. */
  timingWindowMinutes?: number;
  /** Minimum consecutive words for a shared phrase match. Default: 3. */
  minSharedPhraseWords?: number;
  /** Minimum character length for a shared phrase match. Default: 12. */
  minSharedPhraseChars?: number;
  /** Maximum 64-bit Hamming distance for near-identical dHash match. Default: 10. */
  maxDHashDistance?: number;
  /** Minimum Dice score for normalized fuzzy wording match. Default: 0.55. */
  minFuzzySimilarity?: number;
  /** Minimum shared content tokens for fuzzy wording match. Default: 3. */
  minFuzzySharedTokens?: number;
  /** Optional real perceptual hashes computed from user-attached images. */
  realImageHashes?: RealImageHashRecord[];
}
