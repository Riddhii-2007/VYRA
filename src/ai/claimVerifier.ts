import type {
  ClaimVerificationResult,
  RawAiClaim,
  RedactedMessagePayload,
  VerifiedAiClaim,
} from './types';

const MIN_QUOTE_CHARS = 12;
const MIN_QUOTE_WORDS = 3;

function normalizeForMatch(value: string): string {
  return value.normalize('NFC').replace(/\s+/g, ' ').trim();
}

function countWords(value: string): number {
  const trimmed = value.trim();
  if (!trimmed) {
    return 0;
  }
  return trimmed.split(/\s+/).filter(Boolean).length;
}

/**
 * Verifies every AI claim strictly against the EXACT redacted messages that
 * were sent. Drops empty, trivially short, wrong-message, or unmatched quotes.
 *
 * A matching quote confirms only that the text existed in what was sent; it
 * never proves the AI's interpretation is right.
 */
export function verifyAiClaims(
  rawClaims: RawAiClaim[],
  sentMessages: RedactedMessagePayload[]
): ClaimVerificationResult {
  const sentById = new Map(sentMessages.map((m) => [m.messageId, m]));
  const verified: VerifiedAiClaim[] = [];
  const droppedReasons: string[] = [];

  rawClaims.forEach((item, index) => {
    const messageId = item.messageId.trim();
    const claim = item.claim.trim();
    const quote = normalizeForMatch(item.quote);

    if (!claim) {
      droppedReasons.push('Dropped claim with empty text.');
      return;
    }

    const sent = sentById.get(messageId);
    if (!sent) {
      droppedReasons.push(
        `Dropped claim citing unsent or unknown message (${messageId || 'missing ID'}).`
      );
      return;
    }

    if (!quote) {
      droppedReasons.push(`Dropped claim on ${messageId} with an empty quote.`);
      return;
    }

    if (quote.length < MIN_QUOTE_CHARS || countWords(quote) < MIN_QUOTE_WORDS) {
      droppedReasons.push(
        `Dropped claim on ${messageId} because its quote was too short (under ${MIN_QUOTE_WORDS} words or ${MIN_QUOTE_CHARS} characters).`
      );
      return;
    }

    const normalizedSentText = normalizeForMatch(sent.text);
    if (!normalizedSentText.includes(quote)) {
      droppedReasons.push(
        `Dropped claim on ${messageId} because the quote did not match the exact redacted text sent.`
      );
      return;
    }

    verified.push({
      id: `ai-claim-${index + 1}-${messageId}`,
      messageId,
      accountLabel: sent.accountLabel,
      claim,
      quote,
      label: 'AI interpretation',
      rejected: false,
    });
  });

  return {
    verified,
    droppedCount: droppedReasons.length,
    droppedReasons,
  };
}
