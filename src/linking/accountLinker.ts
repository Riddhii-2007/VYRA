import { maskPrivateDetails } from '../detection/privateDetails';
import type { MessageDetectionResult } from '../detection/types';
import type { MediaItem, Message } from '../types/domain';
import { formatShortTime } from '../utils/format';
import { hammingDistance } from './perceptualHash';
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
  const tokens = tokenizeWords(rawText);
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

function formatMessageRef(msg: Message): string {
  return formatShortTime(msg.claimedAt);
}

function computeStrength(reasons: LinkReason[]): LinkStrength {
  const hasWording = reasons.some((r) => r.type === 'shared_wording');
  const hasRealImage = reasons.some((r) => r.type === 'shared_image_hash');
  const hasPlaceholderImage = reasons.some(
    (r) => r.type === 'shared_image_placeholder'
  );
  const hasTiming = reasons.some((r) => r.type === 'timing_burst');

  // Strong requires real corroborating signals: placeholder images alone
  // or with timing can never reach "strong".
  const realSignalCount =
    (hasWording ? 1 : 0) + (hasRealImage ? 1 : 0) + (hasTiming ? 1 : 0);

  if (realSignalCount >= 3 || (hasWording && hasRealImage)) {
    return 'strong';
  }
  if (
    (hasWording && hasTiming) ||
    (hasRealImage && hasTiming) ||
    (hasWording && hasPlaceholderImage) ||
    (hasPlaceholderImage && hasTiming)
  ) {
    return 'moderate';
  }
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
      const reasons: LinkReason[] = [];
      const linkedMsgIds = new Set<string>();
      const linkedMediaIds = new Set<string>();

      // 1. Shared wording (requires each account to have >=1 Warn/Hold message;
      //    no word blocklist; image matches remain unrestricted)
      const hasFlaggedMessage = (list: Message[]) =>
        list.some((m) => {
          const action = detectionResults.get(m.id)?.action;
          return action === 'warn' || action === 'hold';
        });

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
                const heldA =
                  detectionResults.get(a.id)?.action === 'hold' &&
                  !releasedMessageIds.has(a.id);
                const heldB =
                  detectionResults.get(b.id)?.action === 'hold' &&
                  !releasedMessageIds.has(b.id);
                if (heldA || heldB) {
                  wordingTouchesHeld = true;
                }
              }
            }
          }
        }

        if (matchedPhrases.size > 0) {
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
            const ids = [
              ...msgsA
                .filter((m) => m.mediaIds.includes(hA.mediaId))
                .map((m) => m.id),
              ...msgsB
                .filter((m) => m.mediaIds.includes(hB.mediaId))
                .map((m) => m.id),
            ];
            for (const id of ids) {
              linkedMsgIds.add(id);
            }
            matchedRealMedia.add(hA.mediaId);
            matchedRealMedia.add(hB.mediaId);
            linkedMediaIds.add(hA.mediaId);
            linkedMediaIds.add(hB.mediaId);
            reasons.push({
              type: 'shared_image_hash',
              label:
                dist === 0
                  ? 'Matching image fingerprint (exact)'
                  : 'Near-identical image fingerprint',
              detail: `${hA.fileName} and ${hB.fileName} (dHash distance ${dist} of 64).`,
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
        reasons.push({
          type: 'shared_image_placeholder',
          label: 'Shared image placeholder (Simulated)',
          detail: item
            ? `${item.fileName} appears in both accounts (placeholder only, not hashed).`
            : `${mediaId} appears in both accounts (placeholder only, not hashed).`,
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

      links.push({
        id: `link-${accA}-${accB}`,
        accountIds: [accA, accB],
        messageIds: Array.from(linkedMsgIds),
        mediaIds: Array.from(linkedMediaIds),
        reasons,
        strength: computeStrength(reasons),
        isSimulated: reasons.some((r) => r.isSimulated),
        hasOnlySimulatedImage: hasPlaceholder && !hasRealImage,
      });
    }
  }

  return links;
}
