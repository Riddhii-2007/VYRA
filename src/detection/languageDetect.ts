import { LANGUAGE_LABELS, type LanguageCode } from '../types/domain';

const DEVANAGARI_RE = /[\u0900-\u097F]+/g;
const TELUGU_RE = /[\u0C00-\u0C7F]+/g;
const LATIN_WORD_RE = /[A-Za-z][A-Za-z']*/g;

// High-precision Romanized Hindi / Hinglish function & conversational markers.
// Avoid ambiguous English homographs (e.g. "me", "to", "hi", "he", "is", "are", "no").
const HINGLISH_MARKERS: ReadonlySet<string> = new Set([
  'aaj',
  'aao',
  'aaja',
  'aajao',
  'accha',
  'achha',
  'acchhi',
  'achhi',
  'akele',
  'akeli',
  'apna',
  'apne',
  'apni',
  'baat',
  'bahane',
  'bahut',
  'batao',
  'batana',
  'bhej',
  'bhejo',
  'bura',
  'chahta',
  'chahti',
  'chhod',
  'chhupa',
  'dekh',
  'dedo',
  'dobara',
  'dost',
  'dosti',
  'dunga',
  'dungi',
  'ghar',
  'hain',
  'hoga',
  'hoon',
  'hum',
  'itna',
  'jaan',
  'janna',
  'jawab',
  'kaha',
  'kahan',
  'kal',
  'kamre',
  'karna',
  'karo',
  'kaun',
  'kisi',
  'kuch',
  'kya',
  'kyun',
  'lagta',
  'lunga',
  'lungi',
  'maine',
  'mein',
  'mere',
  'meri',
  'mila',
  'milo',
  'milte',
  'mujhe',
  'nahi',
  'pareshan',
  'pasand',
  'pata',
  'pooch',
  'pyaari',
  'raat',
  'raha',
  'rahi',
  'reht',
  'rehti',
  'rehte',
  'sabko',
  'samajh',
  'sharmao',
  'sirf',
  'sundar',
  'tera',
  'teri',
  'theek',
  'thik',
  'toh',
  'tujhe',
  'tum',
  'tumhara',
  'tumhare',
  'tumhe',
  'tumse',
  'wala',
  'walon',
  'yeh',
  'zaroor',
]);

// High-precision Romanized Telugu markers (no English homographs).
const TELUGU_ROMAN_MARKERS: ReadonlySet<string> = new Set([
  'adagaku',
  'adagakandi',
  'andanga',
  'andariki',
  'andaru',
  'asabhya',
  'avudama',
  'bagundi',
  'bagunnav',
  'bayata',
  'cheppaku',
  'cheppu',
  'cheptava',
  'chesta',
  'chestunnav',
  'cheyaku',
  'cheyyoddu',
  'chudu',
  'chustaru',
  'chuskunta',
  'ekkada',
  'enduku',
  'eppudu',
  'epudu',
  'evariki',
  'evaru',
  'ishtam',
  'intlo',
  'ippude',
  'ivvakapote',
  'ivvu',
  'jarugutundo',
  'kaluddam',
  'kapadutaru',
  'kosam',
  'ledu',
  'leru',
  'manchi',
  'matladadam',
  'matladoddu',
  'matladu',
  'naaku',
  'nagna',
  'nannu',
  'neetho',
  'nijanga',
  'ninnu',
  'nuvvu',
  'okkasari',
  'ontariga',
  'pampista',
  'pampu',
  'telusu',
  'telusukovalani',
  'unnara',
  'unnava',
  'untav',
  'untavo',
  'vadalanu',
  'vadiley',
  'vallaki',
  'vishayam',
]);

const STRONG_HINGLISH_PHRASES: readonly RegExp[] = [
  /\bek\s+secret\s+baat\b/i,
  /\bmat\s+(batana|karo|banao|bhejo|poochna)\b/i,
  /\b(dekh\s+lung[aei]|kisi\s+ko\s+mat|theek\s+nahi|pasand\s+nahi|mera\s+number|apna\s+number|ghar\s+ka\s+pata)\b/i,
];

const STRONG_TELUGU_ROMAN_PHRASES: readonly RegExp[] = [
  /\b(secret\s+ga|comfortable\s+ga|na\s+room\s+(ki|ku)|inti\s+address|night\s+free\s+na|boyfriend\s+unnara)\b/i,
];

/**
 * Pure, deterministic offline language identifier for message text.
 *
 * Strictly separates message language from provenance (e.g. "English" vs
 * "Imported from relay or export").
 *
 * Note: `LanguageCode` does not define a separate `te-roman` value; clear
 * Romanized Telugu messages map to `'te'` while Hinglish maps to `'hinglish'`.
 */
export function detectMessageLanguage(text: string): LanguageCode {
  const normalized = text.normalize('NFC').trim();
  if (!normalized) {
    return 'en';
  }

  const devMatches = normalized.match(DEVANAGARI_RE)?.length ?? 0;
  const telMatches = normalized.match(TELUGU_RE)?.length ?? 0;
  const latinWords = (normalized.match(LATIN_WORD_RE) ?? []).map((w) =>
    w.toLowerCase()
  );
  const latinCount = latinWords.length;

  const hasDev = devMatches > 0;
  const hasTel = telMatches > 0;

  if (hasDev && hasTel) {
    return 'mixed';
  }
  if (hasDev) {
    // Allow occasional Latin acronyms/units without misclassifying Hindi as Mixed.
    return latinCount >= 3 && devMatches >= 2 ? 'mixed' : 'hi';
  }
  if (hasTel) {
    return latinCount >= 3 && telMatches >= 2 ? 'mixed' : 'te';
  }

  if (latinCount === 0) {
    return 'en';
  }

  let hinglishHits = 0;
  let teluguRomanHits = 0;
  for (const word of latinWords) {
    if (HINGLISH_MARKERS.has(word)) {
      hinglishHits += 1;
    }
    if (TELUGU_ROMAN_MARKERS.has(word)) {
      teluguRomanHits += 1;
    }
  }

  const strongHinglish = STRONG_HINGLISH_PHRASES.some((re) =>
    re.test(normalized)
  );
  const strongTeluguRoman = STRONG_TELUGU_ROMAN_PHRASES.some((re) =>
    re.test(normalized)
  );

  const isHinglish = hinglishHits >= 2 || (strongHinglish && hinglishHits >= 1);
  const isTeluguRoman =
    teluguRomanHits >= 2 || (strongTeluguRoman && teluguRomanHits >= 1);

  if (isHinglish && isTeluguRoman) {
    return 'mixed';
  }
  if (isTeluguRoman) {
    return latinCount >= 6 && teluguRomanHits / latinCount < 0.25
      ? 'mixed'
      : 'te';
  }
  if (isHinglish) {
    return latinCount >= 6 && hinglishHits / latinCount < 0.25
      ? 'mixed'
      : 'hinglish';
  }

  return 'en';
}

/**
 * Formats a message's language label separately from its provenance label so
 * provenance is never confused with message language.
 */
export function formatLanguageLabel(language: LanguageCode): string {
  return LANGUAGE_LABELS[language];
}
