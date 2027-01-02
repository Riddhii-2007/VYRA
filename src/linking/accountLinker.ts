import { maskPrivateDetails } from '../detection/privateDetails';
import type { MessageDetectionResult } from '../detection/types';
import type { MediaItem, Message } from '../types/domain';
import { formatShortTime } from '../utils/format';
import { hammingDistance } from './perceptualHash';
import {
  computeFuzzyWordingSimilarity,
  stripPrivateDetails,
} from './textSimilarity';
import {
  extractThreatThemes,
  hasActiveHarassmentHit,
  type MatchedTheme,
} from './themeRules';
import type {
  AccountLink,
  AccountLinkingOptions,
  LinkReason,
  LinkStrength,
} from './types';

function tokenizeWords(raw: string): string[] {
  return raw
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    // Keep Unicode letters, combining marks (Devanagari/Telugu), digits, and apostrophes
    .replace(/[^\p{L}\p{M}\p{N}']+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

/**
 * Extracts general consecutive n-gram phrases (minimum word count and character
 * length). Deliberately uses NO domain-specific word blocklist so harmless
 * look-alikes are measured honestly.
 */
function extractPhrases(
  rawText: string,
  minWords: number,
  minChars: number
): Set<string> {
  // Strip private details before generating n-grams so phone numbers,
  // addresses, pincodes, and IDs can never create shared wording matches.
  const tokens = tokenizeWords(stripPrivateDetails(rawText));
  const phrases = new Set<string>();
  if (tokens.length < minWords) {
    return phrases;
  }

  for (let i = 0; i <= tokens.length - minWords; i++) {
    const phrase = tokens.slice(i, i + minWords).join(' ');
    if (phrase.length >= minChars) {
      phrases.add(phrase);
    }
  }
  return phrases;
}

function safeImageFileName(raw: string | null | undefined): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  return trimmed.length > 0 ? trimmed : 'Unnamed image';
}

function formatMessageRef(msg: Message): string {
  return formatShortTime(msg.claimedAt);
}

function computeStrength(
  reasons: LinkReason[],
  hasActiveRisk: boolean
): LinkStrength {
  // Group exact + fuzzy wording as one independent wording channel so an
  // exact phrase copy is not double-counted as two separate signals.
  const hasWording = reasons.some(
    (r) => r.type === 'shared_wording' || r.type === 'fuzzy_wording'
  );
  const hasTheme = reasons.some((r) => r.type === 'shared_threat_theme');
  const hasRealImage = reasons.some((r) => r.type === 'shared_image_hash');
  const hasPlaceholderImage = reasons.some(
    (r) => r.type === 'shared_image_placeholder'
  );
  const hasTiming = reasons.some((r) => r.type === 'timing_burst');

  // Unflagged image matches remain visible for manual review, but without any
  // active harassment/risk signal on either side, timing must not promote them
  // to Moderate.
  if (hasRealImage && !hasActiveRisk && !hasWording && !hasTheme) {
    return 'weak';
  }

  const independentNonSimulatedCount =
    (hasWording ? 1 : 0) +
    (hasTheme ? 1 : 0) +
    (hasRealImage ? 1 : 0) +
    (hasTiming ? 1 : 0);

  // Preserve safety rule: placeholder-only image leads never become Strong.
  if (hasPlaceholderImage && !hasRealImage) {
    return independentNonSimulatedCount >= 1 || hasTiming ? 'moderate' : 'weak';
  }

  // Three or more independent non-simulated signals, or exact wording + real image.
  if (independentNonSimulatedCount >= 3 || (hasWording && hasRealImage)) {
    return 'strong';
  }

  // Two independent non-simulated signals.
  if (independentNonSimulatedCount >= 2) {
    return 'moderate';
  }

  // Shared threat theme alone, wording alone, or placeholder alone.
  return 'weak';
}

function findTimingBurst(
  msgsA: Message[],
  msgsB: Message[],
  windowMs: number
): { messageIds: string[]; spanMinutes: number; earliestAt: string } | null {
  let best: {
    messageIds: string[];
    spanMinutes: number;
    earliestAt: string;
  } | null = null;

  for (const a of msgsA) {
    const tA = new Date(a.claimedAt).getTime();
    for (const b of msgsB) {
      const tB = new Date(b.claimedAt).getTime();
      const diff = Math.abs(tA - tB);
      if (diff <= windowMs) {
        const spanMinutes = Math.max(1, Math.round(diff / 60_000));
        const earliestAt = tA <= tB ? a.claimedAt : b.claimedAt;
        if (!best || diff < best.spanMinutes * 60_000) {
          best = {
            messageIds: [a.id, b.id],
            spanMinutes,
            earliestAt,
          };
        }
      }
    }
  }

  return best;
}

/**
 * Computes on-device explainable account-link leads for distinct incoming
 * accounts. Timing alone NEVER creates a link; it only adds strength to an
 * existing wording or image match.
 */
export function computeAccountLinks(
  messages: Message[],
  media: MediaItem[],
  detectionResults: Map<string, MessageDetectionResult>,
  releasedMessageIds: Set<string>,
  options: AccountLinkingOptions = {}
): AccountLink[] {
  const timingWindowMinutes = options.timingWindowMinutes ?? 15;
  const minWords = options.minSharedPhraseWords ?? 3;
  const minChars = options.minSharedPhraseChars ?? 12;
  const maxDHashDistance = options.maxDHashDistance ?? 10;
  const minFuzzySimilarity = options.minFuzzySimilarity ?? 0.55;
  const minFuzzySharedTokens = options.minFuzzySharedTokens ?? 3;
  const realHashes = options.realImageHashes ?? [];
  const windowMs = timingWindowMinutes * 60_000;

  const incoming = messages.filter((m) => m.direction === 'incoming');
  const byAccount = new Map<string, Message[]>();
  for (const msg of incoming) {
    const list = byAccount.get(msg.accountId);
    if (list) {
      list.push(msg);
    } else {
      byAccount.set(msg.accountId, [msg]);
    }
  }

  const accountIds = Array.from(byAccount.keys()).sort();
  const mediaById = new Map(media.map((m) => [m.id, m]));
  const links: AccountLink[] = [];

  for (let i = 0; i < accountIds.length; i++) {
    for (let j = i + 1; j < accountIds.length; j++) {
      const accA = accountIds[i]!;
      const accB = accountIds[j]!;
      const msgsA = byAccount.get(accA)!;
      const msgsB = byAccount.get(accB)!;

      // Strict isolation: never link Live Telegram messages with Simulated demo messages.
      const isSimA = msgsA.every((m) => m.isSimulated);
      const isSimB = msgsB.every((m) => m.isSimulated);
      const isLiveA = msgsA.every((m) => !m.isSimulated);
      const isLiveB = msgsB.every((m) => !m.isSimulated);
      if ((isSimA && isLiveB) || (isLiveA && isSimB)) {
        continue;
      }

      const reasons: LinkReason[] = [];
      const linkedMsgIds = new Set<string>();
      const linkedMediaIds = new Set<string>();

      const hasFlaggedMessage = (list: Message[]) =>
        list.some((m) => hasActiveHarassmentHit(detectionResults.get(m.id)));

      const isMessageHeld = (msgId: string) =>
        detectionResults.get(msgId)?.action === 'hold' &&
        !releasedMessageIds.has(msgId);

      // 1a. Shared exact wording (requires each account to have >=1 Warn/Hold message)
      let hasExactWording = false;
      if (hasFlaggedMessage(msgsA) && hasFlaggedMessage(msgsB)) {
        const phrasesByMsgA = msgsA.map((m) => ({
          msg: m,
          phrases: extractPhrases(m.text, minWords, minChars),
        }));
        const matchedPhrases = new Set<string>();
        const wordingMsgIds = new Set<string>();
        let wordingTouchesHeld = false;

        for (const b of msgsB) {
          const phrasesB = extractPhrases(b.text, minWords, minChars);
          for (const { msg: a, phrases: phrasesA } of phrasesByMsgA) {
            for (const phrase of phrasesB) {
              if (phrasesA.has(phrase)) {
                matchedPhrases.add(phrase);
                wordingMsgIds.add(a.id);
                wordingMsgIds.add(b.id);
                if (isMessageHeld(a.id) || isMessageHeld(b.id)) {
                  wordingTouchesHeld = true;
                }
              }
            }
          }
        }

        if (matchedPhrases.size > 0) {
          hasExactWording = true;
          const sortedIds = Array.from(wordingMsgIds);
          for (const id of sortedIds) {
            linkedMsgIds.add(id);
          }
          const maskedPhrase = `Matched phrase: "${maskPrivateDetails(
            Array.from(matchedPhrases).sort((x, y) => y.length - x.length)[0]!
          )}"`;

          reasons.push({
            type: 'shared_wording',
            label: 'Similar wording across accounts',
            detail: wordingTouchesHeld
              ? 'Shared phrasing matched (quote hidden because a message is in Protected View).'
              : maskedPhrase,
            hiddenDetail: wordingTouchesHeld ? maskedPhrase : undefined,
            isHidden: wordingTouchesHeld,
            messageIds: sortedIds,
            mediaIds: [],
            isSimulated: false,
          });
        }

        // 1b. Normalized fuzzy wording similarity (catches paraphrased threats)
        // Skip only if exact phrasing already matched the same channel to keep reasons focused.
        if (!hasExactWording) {
          let bestFuzzy: {
            score: number;
            sharedTokens: string[];
            msgA: Message;
            msgB: Message;
          } | null = null;

          for (const a of msgsA) {
            if (!hasActiveHarassmentHit(detectionResults.get(a.id))) {
              continue;
            }
            for (const b of msgsB) {
              if (!hasActiveHarassmentHit(detectionResults.get(b.id))) {
                continue;
              }
              const match = computeFuzzyWordingSimilarity(
                a.text,
                b.text,
                minFuzzySimilarity,
                minFuzzySharedTokens
              );
              if (match && (!bestFuzzy || match.score > bestFuzzy.score)) {
                bestFuzzy = {
                  score: match.score,
                  sharedTokens: match.sharedTokens,
                  msgA: a,
                  msgB: b,
                };
              }
            }
          }

          if (bestFuzzy) {
            const fuzzyIds = [bestFuzzy.msgA.id, bestFuzzy.msgB.id];
            for (const id of fuzzyIds) {
              linkedMsgIds.add(id);
            }
            const fuzzyTouchesHeld =
              isMessageHeld(bestFuzzy.msgA.id) ||
              isMessageHeld(bestFuzzy.msgB.id);
            const maskedSnippet = `Normalized similarity: ${Math.round(
              bestFuzzy.score * 100
            )}% (excerpts hidden; masked previews: "${maskPrivateDetails(
              bestFuzzy.msgA.text
            )}" / "${maskPrivateDetails(bestFuzzy.msgB.text)}")`;

            reasons.push({
              type: 'fuzzy_wording',
              label: 'Similar wording pattern (paraphrased)',
              detail: fuzzyTouchesHeld
                ? `Normalized wording similarity matched (${Math.round(
                    bestFuzzy.score * 100
                  )}%; quote hidden because a message is in Protected View).`
                : `Normalized wording similarity matched (${Math.round(
                    bestFuzzy.score * 100
                  )}% token overlap across masked text).`,
              hiddenDetail: fuzzyTouchesHeld ? maskedSnippet : undefined,
              isHidden: fuzzyTouchesHeld,
              similarityScore: bestFuzzy.score,
              messageIds: fuzzyIds,
              mediaIds: [],
              isSimulated: false,
            });
          }
        }

        // 1c. Shared threat-theme / matched-rule correlation (Warn/Hold only)
        const themesA = new Map<string, { theme: MatchedTheme; msgIds: string[] }>();
        for (const msg of msgsA) {
          for (const theme of extractThreatThemes(detectionResults.get(msg.id))) {
            const existing = themesA.get(theme.id);
            if (existing) {
              existing.msgIds.push(msg.id);
            } else {
              themesA.set(theme.id, { theme, msgIds: [msg.id] });
            }
          }
        }

        const sharedThemeLabels: string[] = [];
        const sharedThemeIds: string[] = [];
        const themeMsgIds = new Set<string>();
        let themeTouchesHeld = false;

        for (const msg of msgsB) {
          for (const theme of extractThreatThemes(detectionResults.get(msg.id))) {
            const entryA = themesA.get(theme.id);
            if (!entryA) {
              continue;
            }
            if (!sharedThemeIds.includes(theme.id)) {
              sharedThemeIds.push(theme.id);
              sharedThemeLabels.push(theme.label);
            }
            for (const idA of entryA.msgIds) {
              themeMsgIds.add(idA);
              if (isMessageHeld(idA)) {
                themeTouchesHeld = true;
              }
            }
            themeMsgIds.add(msg.id);
            if (isMessageHeld(msg.id)) {
              themeTouchesHeld = true;
            }
          }
        }

        if (sharedThemeIds.length > 0) {
          const sortedThemeMsgIds = Array.from(themeMsgIds);
          for (const id of sortedThemeMsgIds) {
            linkedMsgIds.add(id);
          }
          reasons.push({
            type: 'shared_threat_theme',
            label: 'Shared threat theme',
            detail: themeTouchesHeld
              ? `Both accounts triggered ${sharedThemeLabels.join(', ')} (message text hidden in Protected View).`
              : `Both accounts triggered ${sharedThemeLabels.join(', ')}.`,
            isHidden: themeTouchesHeld,
            themeId: sharedThemeIds[0],
            messageIds: sortedThemeMsgIds,
            mediaIds: [],
            isSimulated: false,
          });
        }
      }

      // 2a. Real perceptual image hash match (user-attached bytes only)
      const hashesForA = realHashes.filter((h) =>
        msgsA.some((m) => m.mediaIds.includes(h.mediaId))
      );
      const hashesForB = realHashes.filter((h) =>
        msgsB.some((m) => m.mediaIds.includes(h.mediaId))
      );
      const matchedRealMedia = new Set<string>();
      for (const hA of hashesForA) {
        for (const hB of hashesForB) {
          const dist = hammingDistance(hA.dHash, hB.dHash);
          if (dist <= maxDHashDistance) {
            const idsA = msgsA
              .filter((m) => m.mediaIds.includes(hA.mediaId))
              .map((m) => m.id);
            const idsB = msgsB
              .filter((m) => m.mediaIds.includes(hB.mediaId))
              .map((m) => m.id);
            const ids = [...idsA, ...idsB];
            for (const id of ids) {
              linkedMsgIds.add(id);
            }
            matchedRealMedia.add(hA.mediaId);
            matchedRealMedia.add(hB.mediaId);
            linkedMediaIds.add(hA.mediaId);
            linkedMediaIds.add(hB.mediaId);
            const heldA = idsA.some(isMessageHeld);
            const heldB = idsB.some(isMessageHeld);
            const imageTouchesHeld = heldA || heldB;
            const displayA = heldA
              ? 'Held image (Protected View)'
              : safeImageFileName(hA.fileName);
            const displayB = heldB
              ? 'Held image (Protected View)'
              : safeImageFileName(hB.fileName);
            reasons.push({
              type: 'shared_image_hash',
              label:
                dist === 0
                  ? 'Matching image fingerprint (exact)'
                  : 'Near-identical image fingerprint',
              detail: imageTouchesHeld
                ? `${displayA} and ${displayB} (dHash distance ${dist} of 64; held image filename hidden in Protected View).`
                : `${displayA} and ${displayB} (dHash distance ${dist} of 64).`,
              isHidden: imageTouchesHeld,
              messageIds: Array.from(new Set(ids)),
              mediaIds: Array.from(new Set([hA.mediaId, hB.mediaId])),
              isSimulated: false,
            });
          }
        }
      }

      // 2b. Simulated placeholder image match (explicitly labelled Simulated; never strong alone or with timing)
      const mediaA = new Set(msgsA.flatMap((m) => m.mediaIds));
      const mediaB = new Set(msgsB.flatMap((m) => m.mediaIds));
      for (const mediaId of mediaA) {
        if (!mediaB.has(mediaId) || matchedRealMedia.has(mediaId)) {
          continue;
        }
        const item = mediaById.get(mediaId);
        const ids = [
          ...msgsA.filter((m) => m.mediaIds.includes(mediaId)).map((m) => m.id),
          ...msgsB.filter((m) => m.mediaIds.includes(mediaId)).map((m) => m.id),
        ];
        for (const id of ids) {
          linkedMsgIds.add(id);
        }
        linkedMediaIds.add(mediaId);
        const placeholderTouchesHeld = ids.some(isMessageHeld);
        reasons.push({
          type: 'shared_image_placeholder',
          label: 'Shared image placeholder (Simulated)',
          detail: placeholderTouchesHeld
            ? 'Held image (Protected View) appears in both accounts (placeholder only, not hashed; filename hidden in Protected View).'
            : item
              ? `${safeImageFileName(item.fileName)} appears in both accounts (placeholder only, not hashed).`
              : `${mediaId} appears in both accounts (placeholder only, not hashed).`,
          isHidden: placeholderTouchesHeld,
          messageIds: Array.from(new Set(ids)),
          mediaIds: [mediaId],
          isSimulated: true,
        });
      }

      // CRITICAL RULE: timing alone NEVER creates a link.
      // Only attach the combined timing/co-appearance signal when wording or image matched.
      if (reasons.length === 0) {
        continue;
      }

      const timing = findTimingBurst(msgsA, msgsB, windowMs);
      if (timing) {
        for (const id of timing.messageIds) {
          linkedMsgIds.add(id);
        }
        const refMsg =
          incoming.find((m) => m.claimedAt === timing.earliestAt) ?? msgsA[0]!;
        reasons.push({
          type: 'timing_burst',
          label: 'Appeared close together in time',
          detail: `Messages arrived within about ${timing.spanMinutes} min around ${formatMessageRef(refMsg)}.`,
          messageIds: timing.messageIds,
          mediaIds: [],
          isSimulated: false,
        });
      }

      const hasRealImage = reasons.some((r) => r.type === 'shared_image_hash');
      const hasPlaceholder = reasons.some(
        (r) => r.type === 'shared_image_placeholder'
      );
      const hasActiveRisk =
        hasFlaggedMessage(msgsA) || hasFlaggedMessage(msgsB);

      links.push({
        id: `link-${accA}-${accB}`,
        accountIds: [accA, accB],
        messageIds: Array.from(linkedMsgIds),
        mediaIds: Array.from(linkedMediaIds),
        reasons,
        strength: computeStrength(reasons, hasActiveRisk),
        isSimulated: reasons.some((r) => r.isSimulated),
        hasOnlySimulatedImage: hasPlaceholder && !hasRealImage,
      });
    }
  }

  return links;
}
