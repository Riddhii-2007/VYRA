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

  // Addresses (house/flat/room/plot/door no, pincode with cue, street/road/gali with number)
  candidates.push(
    ...collectMatches(
      text,
      /\b(?:flat|house|h\.?|room|plot|door)\s*(?:no\.?|number|#)?\s*\d+[a-z]?(?:\s*,\s*[^.\n]{2,40})?|\bpin\s*(?:code)?\s*[:\-]?\s*[1-9]\d{5}\b|\b\d{1,4}\s+[a-z]{3,}\s+(?:road|rd|street|st|lane|gali|marg|nagar|colony|sector)\b|(?:पिन\s*कोड\s*[:\-]?\s*[1-9]\d{5}|मकान\s*(?:नंबर|नं)\s*\d+|పిన్\s*కోడ్\s*[:\-]?\s*[1-9]\d{5}|ఇంటి\s*నంబర్\s*\d+)/i,
      'address'
    )
  );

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
