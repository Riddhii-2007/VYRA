import { maskPrivateDetails } from '../detection/privateDetails';
import type { MessageDetectionResult } from '../detection/types';
import type { Account, Message } from '../types/domain';
import { formatFullTime } from '../utils/format';
import type { RedactedCaseResult, RedactedMessagePayload } from './types';

const GENERIC_NAME_TOKENS = new Set([
  'you',
  'the',
  'and',
  'for',
  'from',
  'with',
  'new',
  'test',
  'sender',
  'account',
  'reply',
  'college',
  'library',
  'club',
  'admin',
  'group',
  'saved',
  'user',
  'mock',
  'watch',
  'night',
  'owl',
]);

interface ReplacementRule {
  term: string;
  replacement: string;
  isAscii: boolean;
}

function isPureAsciiWord(value: string): boolean {
  return /^[\x20-\x7E]+$/.test(value);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripParenthetical(displayName: string): string {
  return displayName.replace(/\([^)]*\)/g, '').trim();
}

export function parseExtraWordsInput(raw: string): string[] {
  const seen = new Set<string>();
  const words: string[] = [];
  for (const part of raw.split(/[,;\n]/)) {
    const cleaned = part.normalize('NFC').trim();
    if (cleaned.length < 2) {
      continue;
    }
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      words.push(cleaned);
    }
  }
  return words;
}

function buildAccountLabelMap(
  savedMessages: Message[],
  accounts: Account[]
): Map<string, string> {
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const incomingIds = Array.from(
    new Set(
      savedMessages
        .filter((m) => m.direction === 'incoming')
        .map((m) => m.accountId)
    )
  ).sort();

  const labels = new Map<string, string>();
  incomingIds.forEach((accountId, idx) => {
    const letter =
      idx < 26 ? String.fromCharCode(65 + idx) : String(idx + 1);
    labels.set(accountId, `Account ${letter}`);
  });

  // Also label any other non-self accounts deterministically if referenced by name inside a message
  let extraIdx = incomingIds.length;
  for (const acc of accounts) {
    if (acc.isSelf) {
      labels.set(acc.id, 'My reply');
    } else if (!labels.has(acc.id)) {
      const letter =
        extraIdx < 26 ? String.fromCharCode(65 + extraIdx) : String(extraIdx + 1);
      labels.set(acc.id, `Account ${letter}`);
      extraIdx += 1;
    }
  }

  // Fallback for any incoming ID missing from accounts list
  for (const accId of incomingIds) {
    if (!accountById.has(accId) && !labels.has(accId)) {
      labels.set(accId, 'Account');
    }
  }

  return labels;
}

function buildReplacementRules(
  accounts: Account[],
  labelMap: Map<string, string>,
  extraWordsToHide: string[]
): ReplacementRule[] {
  const rules: ReplacementRule[] = [];
  const seen = new Set<string>();

  const addRule = (term: string, replacement: string) => {
    const normalized = term.normalize('NFC').trim();
    if (normalized.length < 2) {
      return;
    }
    const key = normalized.toLowerCase();
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    rules.push({
      term: normalized,
      replacement,
      isAscii: isPureAsciiWord(normalized),
    });
  };

  // User-supplied extra words / nicknames / Hindi & Telugu spellings take highest priority
  for (const word of extraWordsToHide) {
    addRule(word, '[redacted]');
  }

  for (const acc of accounts) {
    const replacement = acc.isSelf
      ? '[name removed]'
      : labelMap.get(acc.id) ?? '[name removed]';

    const handle = acc.handle.trim();
    if (handle.length >= 2) {
      addRule(handle, replacement);
      if (handle.startsWith('@')) {
        const bare = handle.slice(1);
        if (bare.length >= 3) {
          addRule(bare, replacement);
        }
        // Individual alphabetic tokens inside handles (e.g. "rohan" from "@rohan_v92")
        for (const piece of bare.split(/[._\-\s]+/)) {
          if (
            piece.length >= 3 &&
            /[a-zA-Z]/.test(piece) &&
            !GENERIC_NAME_TOKENS.has(piece.toLowerCase())
          ) {
            addRule(piece, replacement);
          }
        }
      }
    }

    const cleanDisplay = stripParenthetical(acc.displayName);
    if (cleanDisplay.length >= 2) {
      addRule(cleanDisplay, replacement);
      for (const token of cleanDisplay.split(/[\s._\-]+/)) {
        if (
          token.length >= 3 &&
          !GENERIC_NAME_TOKENS.has(token.toLowerCase()) &&
          !/^\d+$/.test(token)
        ) {
          addRule(token, replacement);
        }
      }
    }
  }

  // Sort longest first so full handles/names match before shorter substrings
  rules.sort((a, b) => b.term.length - a.term.length);
  return rules;
}

function replaceAllUnicodeInsensitive(
  input: string,
  term: string,
  replacement: string
): { output: string; count: number } {
  const lowerInput = input.toLowerCase();
  const lowerTerm = term.toLowerCase();
  if (!lowerInput.includes(lowerTerm)) {
    return { output: input, count: 0 };
  }
  let output = '';
  let cursor = 0;
  let count = 0;
  while (cursor < input.length) {
    const idx = lowerInput.indexOf(lowerTerm, cursor);
    if (idx === -1) {
      output += input.slice(cursor);
      break;
    }
    output += input.slice(cursor, idx) + replacement;
    cursor = idx + term.length;
    count += 1;
  }
  return { output, count };
}

function applyReplacementRules(
  text: string,
  rules: ReplacementRule[]
): { output: string; count: number } {
  let current = text.normalize('NFC');
  let count = 0;

  for (const rule of rules) {
    if (rule.isAscii) {
      // Avoid \b because handles may begin with '@' or contain '.' / '_'
      const pattern = new RegExp(
        `(?<![A-Za-z0-9_])${escapeRegExp(rule.term)}(?![A-Za-z0-9_])`,
        'gi'
      );
      current = current.replace(pattern, () => {
        count += 1;
        return rule.replacement;
      });
    } else {
      const res = replaceAllUnicodeInsensitive(
        current,
        rule.term,
        rule.replacement
      );
      current = res.output;
      count += res.count;
    }
  }

  return { output: current, count };
}

export interface BuildRedactedCaseOptions {
  includeHeldMessages: boolean;
  extraWordsToHide?: string[];
}

/**
 * Builds the exact redacted text and structured message array for optional
 * AI case review. Strips images/attachments completely, masks private details
 * first (so UPI IDs mask cleanly), then replaces handles, account names, and
 * user-supplied extra words — including inside message bodies.
 */
export function buildRedactedCasePayload(
  savedMessages: Message[],
  accounts: Account[],
  detectionResults: Map<string, MessageDetectionResult>,
  options: BuildRedactedCaseOptions
): RedactedCaseResult {
  const sorted = [...savedMessages].sort(
    (a, b) =>
      new Date(a.claimedAt).getTime() - new Date(b.claimedAt).getTime()
  );

  const labelMap = buildAccountLabelMap(sorted, accounts);
  const extraWords = options.extraWordsToHide ?? [];
  const rules = buildReplacementRules(accounts, labelMap, extraWords);

  let excludedHeldCount = 0;
  let replacedTermsCount = 0;
  const messages: RedactedMessagePayload[] = [];

  for (const msg of sorted) {
    const isHeld = detectionResults.get(msg.id)?.action === 'hold';
    if (isHeld && !options.includeHeldMessages) {
      excludedHeldCount += 1;
      continue;
    }

    const accountLabel =
      msg.direction === 'outgoing'
        ? 'My reply'
        : labelMap.get(msg.accountId) ?? 'Account';

    // Mask private details before handle/name replacement so UPI/emails stay intact as masks.
    const maskedText = maskPrivateDetails(msg.text);
    const replaced = applyReplacementRules(maskedText, rules);
    replacedTermsCount += replaced.count;

    messages.push({
      messageId: msg.id,
      accountLabel,
      claimedAt: msg.claimedAt,
      text: replaced.output,
    });
  }

  const redactedText = messages
    .map(
      (m) =>
        `${m.messageId} | ${m.accountLabel} | ${formatFullTime(m.claimedAt)}: ${m.text}`
    )
    .join('\n');

  return {
    redactedText,
    messages,
    excludedHeldCount,
    replacedTermsCount,
  };
}
