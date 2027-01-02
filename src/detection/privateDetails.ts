export type PrivateDetailKind =
  | 'aadhaar'
  | 'pan'
  | 'bank_ifsc'
  | 'card'
  | 'upi'
  | 'otp'
  | 'phone'
  | 'address';

export interface PrivateDetailSpan {
  start: number;
  end: number;
  kind: PrivateDetailKind;
  label: string;
  /** Short chip label shown next to blurred dummy characters. */
  shortLabel: string;
  /** Dummy placeholder characters to blur; NEVER derived from real value. */
  dummyText: string;
  /** Text mask kept for clipboard copying, exports, drafts, and logs. */
  mask: string;
}

export const PRIVATE_DETAIL_META: Record<
  PrivateDetailKind,
  { label: string; shortLabel: string; dummyText: string; mask: string }
> = {
  aadhaar: {
    label: 'Aadhaar number',
    shortLabel: 'Aadhaar',
    dummyText: '0000 0000 0000',
    mask: '[Aadhaar hidden]',
  },
  pan: {
    label: 'PAN number',
    shortLabel: 'PAN',
    dummyText: 'XXXXX0000X',
    mask: '[PAN hidden]',
  },
  bank_ifsc: {
    label: 'Bank account or IFSC',
    shortLabel: 'Bank',
    dummyText: '000000000000',
    mask: '[bank detail hidden]',
  },
  card: {
    label: 'Card number',
    shortLabel: 'Card',
    dummyText: '0000 0000 0000 0000',
    mask: '[card hidden]',
  },
  upi: {
    label: 'UPI ID',
    shortLabel: 'UPI',
    dummyText: 'name@bank',
    mask: '[UPI ID hidden]',
  },
  otp: {
    label: 'OTP code',
    shortLabel: 'OTP',
    dummyText: '000000',
    mask: '[OTP hidden]',
  },
  phone: {
    label: 'Phone number',
    shortLabel: 'Phone',
    dummyText: '000-000-0000',
    mask: '[phone hidden]',
  },
  address: {
    label: 'Address',
    shortLabel: 'Address',
    dummyText: 'Hidden street, 000000',
    mask: '[address hidden]',
  },
};

const ORDINARY_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'yahoo.com',
  'yahoo.in',
  'outlook.com',
  'hotmail.com',
  'icloud.com',
  'proton.me',
  'protonmail.com',
  'live.com',
  'rediffmail.com',
]);

const KNOWN_UPI_HANDLES = new Set([
  'okaxis',
  'okhdfcbank',
  'okicici',
  'oksbi',
  'ybl',
  'ibl',
  'axl',
  'paytm',
  'upi',
  'apl',
  'fbl',
  'sbi',
  'icici',
  'hdfcbank',
  'kotak',
  'pnb',
  'boi',
  'cnrb',
  'unionbank',
  'indus',
  'jio',
  'airtel',
  'barodampay',
  'slice',
  'jupiter',
  'waaxis',
  'wahdfcbank',
  'waicici',
  'wasbi',
  'axisbank',
  'rbl',
  'federal',
  'idfcfirst',
]);

function passesLuhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = Number(digits[i]);
    if (double) {
      digit *= 2;
      if (digit > 9) {
        digit -= 9;
      }
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

function collectMatches(
  text: string,
  regex: RegExp,
  kind: PrivateDetailKind,
  accept?: (raw: string, start: number) => boolean,
  override?: { label?: string; shortLabel?: string; dummyText?: string }
): PrivateDetailSpan[] {
  const spans: PrivateDetailSpan[] = [];
  const meta = PRIVATE_DETAIL_META[kind];
  const flags = regex.flags.includes('g') ? regex.flags : `${regex.flags}g`;
  const re = new RegExp(regex.source, flags);

  for (const match of text.matchAll(re)) {
    const start = match.index ?? -1;
    const raw = match[0];
    if (start < 0 || raw.length === 0) {
      continue;
    }
    if (accept && !accept(raw, start)) {
      continue;
    }
    spans.push({
      start,
      end: start + raw.length,
      kind,
      label: override?.label ?? meta.label,
      shortLabel: override?.shortLabel ?? meta.shortLabel,
      dummyText: override?.dummyText ?? meta.dummyText,
      mask: meta.mask,
    });
  }
  return spans;
}

const ADDRESS_UNIT_ANCHOR =
  /\b(?:flat|house|h\.?\s*no\.?|h\.|room|plot|door|apt\.?|apartment|villa|shop|office|block|bldg\.?|building)\s*(?:no\.?|number|#)?\s*[:\-]?\s*(?:\d+[a-z0-9]*(?:[\/\-][a-z0-9]+)*|[a-z]{1,2}[\-\/]\d+[a-z0-9]*(?:[\/\-][a-z0-9]+)*)\b/i;

const ADDRESS_STREET_ANCHOR =
  /\b\d{1,4}[a-z]?(?:\/\d{1,4})?\s+[a-z]{2,}(?:\s+[a-z]{2,})?\s+(?:road|rd|street|st|lane|gali|marg|nagar|colony|sector|avenue|ave|enclave|layout|vihar|heights|residency|apartments?|towers?|complex|plaza|park|phase)\b/i;

const ADDRESS_SIMPLE_ANCHOR =
  /\bpin\s*(?:code)?\s*[:\-]?\s*[1-9]\d{5}\b|(?:पिन\s*कोड\s*[:\-]?\s*[1-9]\d{5}|मकान\s*(?:नंबर|नं)\s*\d+(?:[\/\-]\d+)*|ఇంటి\s*నంబర్\s*\d+(?:[\/\-]\d+)*|పిన్\s*కోడ్\s*[:\-]?\s*[1-9]\d{5})/i;

const ADDRESS_ABBREV_DOT =
  /(?:^|[\s,])(?:no|h|st|rd|opp|nr|dr|ave|bldg|apt|sec|mr|mrs|ms|s|d|c|w)\.$/i;

const ADDRESS_LEADING_PIN =
  /^\s*(?:,|[-–—])?\s*(?:pin\s*(?:code)?\s*[:\-]?\s*)?[1-9]\d{5}\b/i;

const ADDRESS_INNER_PIN = /\b[1-9]\d{5}\b/;

const ADDRESS_INDIA_SUFFIX = /^\s*,\s*(?:india|bharat)\b/i;

const ADDRESS_SEGMENT_STOP_START =
  /^(?:and|but|or|so|then|please|pls|plz|kindly|call|ring|reach|contact|text|msg|message|dm|ping|send|share|save|keep|tell|ask|meet|see|come|go|bring|don'?t|do\s+not|i|i'm|i'll|i've|we|we're|you|you're|my|your|his|her|their|our|this|that|it|it's|if|when|where|while|because|as|phone|mobile|cell|number|no\.?\s*is|email|mail|upi|otp|pan|aadhaar|aadhar|card|bank|ifsc|account|acct|a\/c|khata|thanks|thank\s+you|regards|ok|okay|bye|sorry)\b/i;

const ADDRESS_SEGMENT_CLAUSE_BREAK =
  /\s+and\s+(?:i|we|you|he|she|they|my|your|his|her|our|their|please|pls|call|text|msg|message|dm|send|share|save|meet|see|come|go|bring|tell|ask|keep|don'?t|do\s+not|it|this|that)\b|\s+(?:but|please|pls|plz|kindly|don'?t|do\s+not|call\s+me|text\s+me|msg\s+me|message\s+me|dm\s+me|reach\s+me|contact\s+me|send\s+me|share\s+it|save\s+my|my\s+(?:phone|mobile|number|email|otp|upi|pan|aadhaar|aadhar|card|bank|ifsc|account))\b/i;

const ADDRESS_UNPUNCTUATED_PIN_TAIL =
  /^\s+(?:[a-z][a-z.'\/-]*\s+){1,10}(?:[-–—]\s*)?(?:pin\s*(?:code)?\s*[:\-]?\s*)?[1-9]\d{5}\b/i;

const ADDRESS_UNPUNCTUATED_STOP_WORDS =
  /\b(?:has|have|had|is|are|was|were|will|can|should|would|could|fee|cost|price|rs\.?|inr|rupees|pay|paid|amount|total|bill|rent|deposit|budget|please|call|text|msg|message|send|share|save|and|but|or|so|then|tomorrow|today|tonight|yesterday)\b/i;

const MAX_ADDRESS_SEGMENTS = 8;
const MAX_ADDRESS_SEGMENT_LEN = 80;
const MAX_ADDRESS_SPAN_LEN = 220;

function readCommaSegmentEnd(text: string, from: number): number {
  const limit = Math.min(text.length, from + MAX_ADDRESS_SEGMENT_LEN);
  let i = from;
  while (i < limit) {
    const ch = text[i]!;
    if (ch === ',' || ch === ';' || ch === '!' || ch === '?' || ch === '\n' || ch === '\r') {
      return i;
    }
    if (ch === '.') {
      const soFar = text.slice(from, i + 1);
      // Keep common address abbreviations like "No.", "St.", "Opp." inside the segment
      if (!ADDRESS_ABBREV_DOT.test(soFar)) {
        return i;
      }
    }
    i++;
  }
  return i;
}

function extendAddressSpan(text: string, anchorStart: number, anchorEnd: number): number {
  let end = anchorEnd;
  let segmentsAccepted = 0;

  while (segmentsAccepted < MAX_ADDRESS_SEGMENTS) {
    const rest = text.slice(end);
    if (rest.length === 0) {
      break;
    }

    // Immediate trailing PIN code closes an address (e.g. "Flat 204 - 500081", ", 500081")
    const leadingPin = ADDRESS_LEADING_PIN.exec(rest);
    if (leadingPin && end + leadingPin[0].length - anchorStart <= MAX_ADDRESS_SPAN_LEN) {
      end += leadingPin[0].length;
      const indiaAfterPin = ADDRESS_INDIA_SUFFIX.exec(text.slice(end));
      if (indiaAfterPin && end + indiaAfterPin[0].length - anchorStart <= MAX_ADDRESS_SPAN_LEN) {
        end += indiaAfterPin[0].length;
      }
      break;
    }

    // Comma-separated address component (building, street, locality, city, state, optional PIN)
    const commaMatch = /^\s*,\s*/.exec(rest);
    if (!commaMatch) {
      // Allow a comma-less address that ends explicitly in a 6-digit Indian PIN code
      if (segmentsAccepted === 0) {
        const tailMatch = ADDRESS_UNPUNCTUATED_PIN_TAIL.exec(rest);
        if (
          tailMatch &&
          !ADDRESS_UNPUNCTUATED_STOP_WORDS.test(tailMatch[0]) &&
          end + tailMatch[0].length - anchorStart <= MAX_ADDRESS_SPAN_LEN
        ) {
          end += tailMatch[0].length;
        }
      }
      break;
    }

    const segStart = end + commaMatch[0].length;
    const rawSegEnd = readCommaSegmentEnd(text, segStart);
    let segText = text.slice(segStart, rawSegEnd).replace(/\s+$/, '');
    if (segText.length === 0) {
      break;
    }
    if (ADDRESS_SEGMENT_STOP_START.test(segText)) {
      break;
    }

    // Stop if a segment contains a PIN code so trailing prose after the PIN stays exposed
    let hitClosingPin = false;
    const pinMatch = ADDRESS_INNER_PIN.exec(segText);
    if (pinMatch && pinMatch.index !== undefined) {
      segText = segText.slice(0, pinMatch.index + pinMatch[0].length).replace(/\s+$/, '');
      hitClosingPin = true;
    } else {
      const clauseBreak = ADDRESS_SEGMENT_CLAUSE_BREAK.exec(segText);
      if (clauseBreak && clauseBreak.index !== undefined) {
        segText = segText.slice(0, clauseBreak.index).replace(/[\s,\-–—]+$/, '');
        if (segText.length === 0) {
          break;
        }
        const nextEnd = segStart + segText.length;
        if (nextEnd - anchorStart <= MAX_ADDRESS_SPAN_LEN) {
          end = nextEnd;
        }
        break;
      }
    }

    // Reject if truncating mid-word at the segment cap would leave a partial fragment
    if (
      !hitClosingPin &&
      rawSegEnd === segStart + MAX_ADDRESS_SEGMENT_LEN &&
      rawSegEnd < text.length &&
      /\w/.test(text[rawSegEnd]!)
    ) {
      break;
    }

    const nextEnd = segStart + segText.length;
    if (nextEnd - anchorStart > MAX_ADDRESS_SPAN_LEN) {
      break;
    }

    end = nextEnd;
    segmentsAccepted++;

    if (hitClosingPin) {
      const indiaAfterPin = ADDRESS_INDIA_SUFFIX.exec(text.slice(end));
      if (indiaAfterPin && end + indiaAfterPin[0].length - anchorStart <= MAX_ADDRESS_SPAN_LEN) {
        end += indiaAfterPin[0].length;
      }
      break;
    }
  }

  return end;
}

function collectAddressMatches(text: string): PrivateDetailSpan[] {
  const meta = PRIVATE_DETAIL_META.address;
  const spans: PrivateDetailSpan[] = [];
  const combined = new RegExp(
    `(${ADDRESS_UNIT_ANCHOR.source}|${ADDRESS_STREET_ANCHOR.source})|(${ADDRESS_SIMPLE_ANCHOR.source})`,
    'gi'
  );

  let cursor = 0;
  while (cursor < text.length) {
    combined.lastIndex = cursor;
    const match = combined.exec(text);
    if (!match || match.index === undefined || match[0].length === 0) {
      break;
    }
    const start = match.index;
    const anchorEnd = start + match[0].length;
    const isExtendable = match[1] !== undefined;
    const end = isExtendable ? extendAddressSpan(text, start, anchorEnd) : anchorEnd;

    spans.push({
      start,
      end,
      kind: 'address',
      label: meta.label,
      shortLabel: meta.shortLabel,
      dummyText: meta.dummyText,
      mask: meta.mask,
    });
    cursor = Math.max(end, start + 1);
  }

  return spans;
}

const PRIORITY: Record<PrivateDetailKind, number> = {
  card: 8,
  aadhaar: 7,
  bank_ifsc: 6,
  pan: 5,
  upi: 4,
  otp: 3,
  phone: 2,
  address: 1,
};

/**
 * Detects private detail spans WITHOUT storing raw matched text.
 * Used for on-screen masking, masked copying, detection, and log redaction.
 */
export function findPrivateDetails(text: string): PrivateDetailSpan[] {
  const candidates: PrivateDetailSpan[] = [];

  // Card number (13-19 digits, Luhn validated to avoid random numbers)
  candidates.push(
    ...collectMatches(
      text,
      /(?<!\d)(?:\d[ -]?){13,18}\d(?!\d)/,
      'card',
      (raw) => {
        const digits = raw.replace(/\D/g, '');
        return digits.length >= 13 && digits.length <= 19 && passesLuhn(digits);
      }
    )
  );

  // Aadhaar (12 digits, starts with 2-9, spaces or hyphens allowed)
  candidates.push(
    ...collectMatches(
      text,
      /(?<!\d)[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}(?!\d)/,
      'aadhaar'
    )
  );

  // PAN (ABCDE1234F)
  candidates.push(
    ...collectMatches(text, /\b[A-Z]{5}\d{4}[A-Z]\b/, 'pan')
  );

  // IFSC code (ABCD0123456)
  candidates.push(
    ...collectMatches(
      text,
      /\b[A-Z]{4}0[A-Z0-9]{6}\b/,
      'bank_ifsc',
      undefined,
      {
        label: 'IFSC code',
        shortLabel: 'IFSC',
        dummyText: 'XXXX0000000',
      }
    )
  );

  // Labelled bank account number (9-18 digits after account/a/c/bank/khata/IFSC cue)
  candidates.push(
    ...collectMatches(
      text,
      /(?:\b(?:a\/c|acct|account|acc|bank|khata)\s*(?:no\.?|number|#|:)?\s*|खाता\s*(?:नंबर|नं)?\s*[:\-]?\s*|ఖాతా\s*(?:నంబర్)?\s*[:\-]?\s*)\d{9,18}(?!\d)/i,
      'bank_ifsc'
    )
  );

  // UPI ID (name@handle), ignoring ordinary emails
  candidates.push(
    ...collectMatches(
      text,
      /\b[a-zA-Z0-9._-]{2,}@[a-zA-Z0-9.-]{2,}\b/,
      'upi',
      (raw) => {
        const handle = (raw.split('@')[1] ?? '').toLowerCase();
        if (ORDINARY_EMAIL_DOMAINS.has(handle)) {
          return false;
        }
        if (handle.includes('.')) {
          return false;
        }
        return KNOWN_UPI_HANDLES.has(handle) || /\bupi\b/i.test(text);
      }
    )
  );

  // OTP (4-8 digits near OTP/verification-code cue)
  candidates.push(
    ...collectMatches(
      text,
      /(?:\b(?:otp|one[\s-]time\s+password|verification\s+code|passcode)\s*(?:is|:|-)?\s*|ओटीपी\s*(?:है|:|-)?\s*|ఓటీపీ\s*(?:is|:|-)?\s*)\d{4,8}(?!\d)/i,
      'otp'
    )
  );

  // Phone numbers (all common Indian 10-digit formats including 987-654-3210, 98765 43 210, +91 ...)
  candidates.push(
    ...collectMatches(
      text,
      /(?<!\d)(?:(?:\+91|91|0)[\s-]?)?[6-9]\d{2}[\s-]?\d{2,3}[\s-]?\d{2}[\s-]?\d{2,3}(?!\d)/,
      'phone',
      (raw) => {
        const digits = raw.replace(/\D/g, '');
        const normalized =
          digits.length === 12 && digits.startsWith('91')
            ? digits.slice(2)
            : digits.length === 11 && digits.startsWith('0')
              ? digits.slice(1)
              : digits;
        return normalized.length === 10 && /^[6-9]/.test(normalized);
      }
    )
  );

  // Addresses (full multi-part house/flat/street sequences, locality/city/state, PIN code, Hindi/Telugu cues)
  candidates.push(...collectAddressMatches(text));

  // Resolve overlaps by highest priority, then longest span
  candidates.sort((a, b) => {
    const pDiff = PRIORITY[b.kind] - PRIORITY[a.kind];
    if (pDiff !== 0) {
      return pDiff;
    }
    return b.end - b.start - (a.end - a.start);
  });

  const accepted: PrivateDetailSpan[] = [];
  for (const span of candidates) {
    const overlaps = accepted.some(
      (existing) => span.start < existing.end && span.end > existing.start
    );
    if (!overlaps) {
      accepted.push(span);
    }
  }

  return accepted.sort((a, b) => a.start - b.start);
}

export function maskPrivateDetails(text: string): string {
  const spans = findPrivateDetails(text);
  if (spans.length === 0) {
    return text;
  }
  let out = '';
  let cursor = 0;
  for (const span of spans) {
    out += text.slice(cursor, span.start);
    out += span.mask;
    cursor = span.end;
  }
  out += text.slice(cursor);
  return out;
}

export function maskForLog(value: string): string {
  return maskPrivateDetails(value);
}
