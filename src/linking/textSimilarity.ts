import { findPrivateDetails } from '../detection/privateDetails';

/**
 * Pure TypeScript normalization and bounded fuzzy wording similarity.
 *
 * Uses Unicode-safe tokenization (supports English, Hinglish, Hindi Devanagari,
 * and Telugu) and a small, transparent set of structural/concept normalizations
 * without domain-specific blocklists for faking look-alike tests.
 * Private detail spans are stripped before tokenizing so phone/ID numbers never
 * inflate or dilute wording similarity.
 */

const CONTRACTION_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\bcan'?t\b/g, 'cannot'],
  [/\bwon'?t\b/g, 'will not'],
  [/\bdon'?t\b/g, 'do not'],
  [/\bi'?ll\b/g, 'i will'],
  [/\byou'?re\b/g, 'you are'],
  [/\bur\b/g, 'your'],
  [/\bu\b/g, 'you'],
  [/\bshud\b/g, 'should'],
];

const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'is',
  'am',
  'are',
  'was',
  'were',
  'be',
  'to',
  'in',
  'at',
  'of',
  'on',
  'by',
  'with',
  'from',
  'for',
  'as',
  'me',
  'my',
  'mine',
  'you',
  'your',
  'yours',
  'i',
  'we',
  'our',
  'us',
  'it',
  'this',
  'that',
  'and',
  'or',
  'so',
  'just',
  'very',
  'really',
]);

const CONCEPT_FOLDING: Record<string, string> = {
  study: 'place_study',
  college: 'place_study',
  school: 'place_study',
  university: 'place_study',
  campus: 'place_study',
  work: 'place_work',
  office: 'place_work',
  workplace: 'place_work',
  live: 'place_home',
  stay: 'place_home',
  home: 'place_home',
  house: 'place_home',
  hostel: 'place_home',
  pg: 'place_home',
  flat: 'place_home',
  room: 'place_home',
  hide: 'verb_evade',
  avoid: 'verb_evade',
  escape: 'verb_evade',
  run: 'verb_evade',
};

export function stripPrivateDetails(raw: string): string {
  const spans = findPrivateDetails(raw);
  if (spans.length === 0) {
    return raw;
  }
  let out = '';
  let cursor = 0;
  for (const span of spans) {
    out += raw.slice(cursor, span.start) + ' ';
    cursor = span.end;
  }
  out += raw.slice(cursor);
  return out;
}

export function normalizeTextForSimilarity(raw: string): string {
  let text = stripPrivateDetails(raw)
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'");

  for (const [pattern, replacement] of CONTRACTION_REPLACEMENTS) {
    text = text.replace(pattern, replacement);
  }

  return text
    // Keep Unicode letters, combining marks (Devanagari/Telugu), and digits
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractContentTokens(raw: string): string[] {
  const normalized = normalizeTextForSimilarity(raw);
  if (!normalized) {
    return [];
  }
  const tokens: string[] = [];
  for (const token of normalized.split(' ')) {
    if (token.length < 2 || STOP_WORDS.has(token)) {
      continue;
    }
    tokens.push(CONCEPT_FOLDING[token] ?? token);
  }
  return tokens;
}

export interface FuzzySimilarityMatch {
  score: number;
  sharedTokenCount: number;
  sharedTokens: string[];
}

/**
 * Computes Dice coefficient over deduplicated normalized content tokens.
 * Returns null when the overlap falls below minimum token or score thresholds.
 */
export function computeFuzzyWordingSimilarity(
  textA: string,
  textB: string,
  minScore = 0.55,
  minSharedTokens = 3
): FuzzySimilarityMatch | null {
  const setA = new Set(extractContentTokens(textA));
  const setB = new Set(extractContentTokens(textB));
  if (setA.size === 0 || setB.size === 0) {
    return null;
  }

  const shared: string[] = [];
  for (const token of setA) {
    if (setB.has(token)) {
      shared.push(token);
    }
  }

  if (shared.length < minSharedTokens) {
    return null;
  }

  const score = (2 * shared.length) / (setA.size + setB.size);
  if (score < minScore) {
    return null;
  }

  return {
    score: Math.round(score * 100) / 100,
    sharedTokenCount: shared.length,
    sharedTokens: shared.sort(),
  };
}
