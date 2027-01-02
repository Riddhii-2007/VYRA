import type { Message } from '../types/domain';
import type {
  MessageProgressionInfo,
  ProgressionEvidenceRef,
  ProgressionEvidenceSignal,
  ProgressionStage,
  ProgressionStageNumber,
  RuleHit,
} from './types';

export type {
  MessageProgressionInfo,
  ProgressionEvidenceRef,
  ProgressionEvidenceSignal,
  ProgressionStage,
  ProgressionStageNumber,
} from './types';

export const MS_PER_HOUR = 60 * 60 * 1000;
export const MS_PER_DAY = 24 * MS_PER_HOUR;

/**
 * Configurable rolling windows for ordinary progression context.
 * These defaults are starting values, NOT universal assumptions:
 * slow-burn grooming or delayed harassment can span longer than 7 days.
 */
export interface ProgressionWindowConfig {
  sweetTalkWindowMs: number;
  discomfortWindowMs: number;
  probingWindowMs: number;
  pressureWindowMs: number;
}

export const DEFAULT_PROGRESSION_WINDOWS: Readonly<ProgressionWindowConfig> =
  Object.freeze({
    sweetTalkWindowMs: 7 * MS_PER_DAY,
    discomfortWindowMs: 14 * MS_PER_DAY,
    probingWindowMs: 7 * MS_PER_DAY,
    pressureWindowMs: 14 * MS_PER_DAY,
  });

/**
 * Explicit refusal evidence kept separate from ordinary context decay so
 * expiring a soft opener never erases refusal history.
 */
export interface RefusalTrackingState {
  sawRefusal: boolean;
  refusalAtMs: number | null;
  refusalMessageIds: string[];
  closingSeenAfterRefusal: boolean;
  postRefusalContactCount: number;
}

export interface ProgressionTimedEvent {
  messageId: string;
  /** `null` when both `claimedAt` and `importedAt` are invalid/missing (never invented). */
  atMs: number | null;
  /** Original signal type captured when the event occurred. */
  signal?: ProgressionEvidenceSignal;
}

/**
 * Per-thread progression state.
 * Stage classification is strictly separate from triage action severity:
 * Stage 5 does not independently manufacture a Hold; existing rules remain
 * authoritative for `warn`/`hold`.
 */
export interface ThreadProgressionState {
  currentStage: ProgressionStageNumber;
  lastSweetTalkAtMs: number | null;
  sweetTalkMessageIds: string[];
  /** Optional per-opener timestamps so newer openers do not keep expired ones active. */
  sweetTalkEvents?: ProgressionTimedEvent[];
  lastDiscomfortAtMs: number | null;
  discomfortMessageIds: string[];
  probingEvents: ProgressionTimedEvent[];
  pressureEvents: ProgressionTimedEvent[];
  lastActiveRiskAtMs: number | null;
  refusal: RefusalTrackingState;
}

export interface ContextExpiryReport {
  sweetTalk: boolean;
  discomfort: boolean;
  probing: boolean;
  pressure: boolean;
}

export type TimestampedMessage = Pick<
  Message,
  'id' | 'claimedAt' | 'importedAt'
>;

const STAGE_TO_NUMBER: Record<ProgressionStage, ProgressionStageNumber> = {
  friendly_interaction: 1,
  personal_probing: 2,
  boundary_testing: 3,
  pressure_manipulation: 4,
  threat_coercion: 5,
};

const NUMBER_TO_STAGE: Record<ProgressionStageNumber, ProgressionStage> = {
  1: 'friendly_interaction',
  2: 'personal_probing',
  3: 'boundary_testing',
  4: 'pressure_manipulation',
  5: 'threat_coercion',
};

export function stageToNumber(stage: ProgressionStage): ProgressionStageNumber {
  return STAGE_TO_NUMBER[stage];
}

export function numberToStage(num: ProgressionStageNumber): ProgressionStage {
  return NUMBER_TO_STAGE[num];
}

export function createInitialThreadProgressionState(): ThreadProgressionState {
  return {
    currentStage: 1,
    lastSweetTalkAtMs: null,
    sweetTalkMessageIds: [],
    sweetTalkEvents: [],
    lastDiscomfortAtMs: null,
    discomfortMessageIds: [],
    probingEvents: [],
    pressureEvents: [],
    lastActiveRiskAtMs: null,
    refusal: {
      sawRefusal: false,
      refusalAtMs: null,
      refusalMessageIds: [],
      closingSeenAfterRefusal: false,
      postRefusalContactCount: 0,
    },
  };
}

/**
 * Pure immutable append of a minimal evidence reference.
 * Copies only `{ messageId, signal, claimedAt }` so raw message text or
 * unmasked PII can never be stored inside progression metadata.
 */
export function addEvidenceRef(
  refs: readonly ProgressionEvidenceRef[],
  candidate: ProgressionEvidenceRef
): ProgressionEvidenceRef[] {
  const exists = refs.some(
    (ref) =>
      ref.messageId === candidate.messageId && ref.signal === candidate.signal
  );
  if (exists) {
    return [...refs];
  }
  return [
    ...refs,
    {
      messageId: candidate.messageId,
      signal: candidate.signal,
      claimedAt: candidate.claimedAt,
    },
  ];
}

export function parseIsoTimestampMs(raw: string | null | undefined): number | null {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return null;
  }
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Resolves a message's effective timestamp safely: prefers `claimedAt`, falls
 * back to `importedAt`, and returns `null` when both are invalid (never throws).
 */
export function parseMessageTimestampMs(msg: TimestampedMessage): number | null {
  const claimed = parseIsoTimestampMs(msg.claimedAt);
  if (claimed !== null) {
    return claimed;
  }
  return parseIsoTimestampMs(msg.importedAt);
}

function compareOptionalTimestamps(a: number | null, b: number | null): number {
  if (a === b) {
    return 0;
  }
  if (a === null) {
    return 1;
  }
  if (b === null) {
    return -1;
  }
  return a < b ? -1 : 1;
}

/**
 * Pure deterministic chronological comparator.
 * Order: effective timestamp (`claimedAt` -> `importedAt`) -> `importedAt` -> `id`.
 * Messages with invalid timestamps sort after valid ones without throwing.
 */
export function compareMessagesChronologically(
  a: TimestampedMessage,
  b: TimestampedMessage
): number {
  const primaryDiff = compareOptionalTimestamps(
    parseMessageTimestampMs(a),
    parseMessageTimestampMs(b)
  );
  if (primaryDiff !== 0) {
    return primaryDiff;
  }

  const importedDiff = compareOptionalTimestamps(
    parseIsoTimestampMs(a.importedAt),
    parseIsoTimestampMs(b.importedAt)
  );
  if (importedDiff !== 0) {
    return importedDiff;
  }

  if (a.id === b.id) {
    return 0;
  }
  return a.id < b.id ? -1 : 1;
}

/**
 * Checks whether `eventAtMs` falls within `windowMs` before (or equal to)
 * `referenceAtMs`. Exact boundary (`elapsed === windowMs`) is active;
 * `elapsed > windowMs` is expired. Invalid or reversed timestamps return `false`.
 */
export function isTimestampWithinWindow(
  eventAtMs: number | null,
  referenceAtMs: number | null,
  windowMs: number
): boolean {
  if (
    eventAtMs === null ||
    referenceAtMs === null ||
    !Number.isFinite(eventAtMs) ||
    !Number.isFinite(referenceAtMs) ||
    !Number.isFinite(windowMs) ||
    windowMs <= 0
  ) {
    return false;
  }
  const elapsed = referenceAtMs - eventAtMs;
  return elapsed >= 0 && elapsed <= windowMs;
}

/**
 * Evaluates refusal state independently from ordinary context decay.
 * When `refusalWindowMs` is `null` (default), recorded refusal stays active.
 */
export function isRefusalActive(
  refusal: RefusalTrackingState,
  referenceAtMs: number | null,
  refusalWindowMs: number | null = null
): boolean {
  if (!refusal.sawRefusal) {
    return false;
  }
  if (refusalWindowMs === null) {
    return true;
  }
  return isTimestampWithinWindow(
    refusal.refusalAtMs,
    referenceAtMs,
    refusalWindowMs
  );
}

function appendUniqueTimedEvent(
  events: readonly ProgressionTimedEvent[],
  candidate: ProgressionTimedEvent
): ProgressionTimedEvent[] {
  if (events.some((ev) => ev.messageId === candidate.messageId)) {
    return [...events];
  }
  return [...events, candidate];
}

function dedupeTimedEvents(
  events: readonly ProgressionTimedEvent[]
): ProgressionTimedEvent[] {
  const seen = new Set<string>();
  const unique: ProgressionTimedEvent[] = [];
  for (const ev of events) {
    if (!seen.has(ev.messageId)) {
      seen.add(ev.messageId);
      unique.push(ev);
    }
  }
  return unique;
}

function computeActiveStage(
  previousStage: ProgressionStageNumber,
  keptProbing: readonly ProgressionTimedEvent[],
  keptPressure: readonly ProgressionTimedEvent[],
  hasActiveDiscomfort: boolean,
  refusal: RefusalTrackingState
): ProgressionStageNumber {
  // Stage 5 (explicit threat, coercion, or sexual harassment) does not decay automatically.
  if (previousStage === 5) {
    return 5;
  }

  const hasStandalonePressure = keptPressure.some(
    (ev) => ev.signal === 'isolation_secrecy_private_room'
  );
  if (
    hasStandalonePressure ||
    keptPressure.length >= 2 ||
    (keptPressure.length >= 1 && (hasActiveDiscomfort || refusal.sawRefusal)) ||
    (refusal.sawRefusal && refusal.postRefusalContactCount >= 2)
  ) {
    return 4;
  }

  if (
    keptProbing.length >= 2 ||
    (keptProbing.length >= 1 && hasActiveDiscomfort) ||
    (refusal.sawRefusal && refusal.postRefusalContactCount >= 1)
  ) {
    return 3;
  }

  if (keptProbing.length >= 1) {
    return 2;
  }

  return 1;
}

/**
 * Returns a new state with expired ordinary context pruned using the supplied
 * window config. Recomputes `currentStage` from surviving active evidence
 * (never decaying Stage 5 automatically). Never mutates input state and never
 * clears `state.refusal`.
 * Events with `atMs: null` are never treated as indefinitely active once a
 * valid reference timestamp is available.
 * If `referenceAtMs` is invalid (`null`), existing valid context is not expired.
 */
export function pruneExpiredContext(
  state: ThreadProgressionState,
  referenceAtMs: number | null,
  windows: Partial<ProgressionWindowConfig> = {}
): { state: ThreadProgressionState; expired: ContextExpiryReport } {
  const effective: ProgressionWindowConfig = {
    ...DEFAULT_PROGRESSION_WINDOWS,
    ...windows,
  };

  if (referenceAtMs === null || !Number.isFinite(referenceAtMs)) {
    return {
      state: {
        ...state,
        sweetTalkMessageIds: [...state.sweetTalkMessageIds],
        ...(state.sweetTalkEvents !== undefined
          ? { sweetTalkEvents: dedupeTimedEvents(state.sweetTalkEvents) }
          : {}),
        discomfortMessageIds: [...state.discomfortMessageIds],
        probingEvents: dedupeTimedEvents(state.probingEvents),
        pressureEvents: dedupeTimedEvents(state.pressureEvents),
        refusal: {
          ...state.refusal,
          refusalMessageIds: [...state.refusal.refusalMessageIds],
        },
      },
      expired: {
        sweetTalk: false,
        discomfort: false,
        probing: false,
        pressure: false,
      },
    };
  }

  let sweetTalkExpired = false;
  let nextSweetTalkEvents: ProgressionTimedEvent[] | undefined = undefined;
  let nextSweetTalkIds: string[];
  let nextLastSweetTalkAtMs: number | null;

  if (state.sweetTalkEvents !== undefined) {
    const dedupedSweetTalk = dedupeTimedEvents(state.sweetTalkEvents);
    const keptSweetTalk = dedupedSweetTalk.filter(
      (ev) =>
        ev.atMs !== null &&
        isTimestampWithinWindow(
          ev.atMs,
          referenceAtMs,
          effective.sweetTalkWindowMs
        )
    );
    sweetTalkExpired = keptSweetTalk.length < dedupedSweetTalk.length;
    nextSweetTalkEvents = keptSweetTalk;
    nextSweetTalkIds = keptSweetTalk.map((ev) => ev.messageId);
    nextLastSweetTalkAtMs =
      keptSweetTalk.length > 0
        ? Math.max(...keptSweetTalk.map((ev) => ev.atMs as number))
        : null;
  } else {
    sweetTalkExpired =
      state.lastSweetTalkAtMs !== null &&
      !isTimestampWithinWindow(
        state.lastSweetTalkAtMs,
        referenceAtMs,
        effective.sweetTalkWindowMs
      );
    nextSweetTalkIds = sweetTalkExpired ? [] : [...state.sweetTalkMessageIds];
    nextLastSweetTalkAtMs = sweetTalkExpired ? null : state.lastSweetTalkAtMs;
  }

  const discomfortExpired =
    state.lastDiscomfortAtMs !== null &&
    !isTimestampWithinWindow(
      state.lastDiscomfortAtMs,
      referenceAtMs,
      effective.discomfortWindowMs
    );

  const dedupedProbing = dedupeTimedEvents(state.probingEvents);
  const keptProbing = dedupedProbing.filter(
    (ev) =>
      ev.atMs !== null &&
      isTimestampWithinWindow(ev.atMs, referenceAtMs, effective.probingWindowMs)
  );
  const probingExpired = keptProbing.length < dedupedProbing.length;

  const dedupedPressure = dedupeTimedEvents(state.pressureEvents);
  const keptPressure = dedupedPressure.filter(
    (ev) =>
      ev.atMs !== null &&
      isTimestampWithinWindow(
        ev.atMs,
        referenceAtMs,
        effective.pressureWindowMs
      )
  );
  const pressureExpired = keptPressure.length < dedupedPressure.length;

  const nextDiscomfortIds = discomfortExpired
    ? []
    : [...state.discomfortMessageIds];
  const hasActiveDiscomfort =
    !discomfortExpired &&
    (state.lastDiscomfortAtMs !== null || nextDiscomfortIds.length > 0);

  const nextStage = computeActiveStage(
    state.currentStage,
    keptProbing,
    keptPressure,
    hasActiveDiscomfort,
    state.refusal
  );

  return {
    state: {
      currentStage: nextStage,
      lastSweetTalkAtMs: nextLastSweetTalkAtMs,
      sweetTalkMessageIds: nextSweetTalkIds,
      ...(nextSweetTalkEvents !== undefined
        ? { sweetTalkEvents: nextSweetTalkEvents }
        : {}),
      lastDiscomfortAtMs: discomfortExpired ? null : state.lastDiscomfortAtMs,
      discomfortMessageIds: nextDiscomfortIds,
      probingEvents: keptProbing,
      pressureEvents: keptPressure,
      lastActiveRiskAtMs: state.lastActiveRiskAtMs,
      // Refusal state is intentionally preserved separate from ordinary decay.
      refusal: {
        ...state.refusal,
        refusalMessageIds: [...state.refusal.refusalMessageIds],
      },
    },
    expired: {
      sweetTalk: sweetTalkExpired,
      discomfort: discomfortExpired,
      probing: probingExpired,
      pressure: pressureExpired,
    },
  };
}

export interface ShadowProgressionInput {
  message: Pick<Message, 'id' | 'direction' | 'claimedAt' | 'importedAt'>;
  matchedRules: readonly RuleHit[];
  /** True when the existing rule engine matched a sweet-talk opener on this message. */
  hadSweetTalkOpener: boolean;
  /**
   * Optional normalized message text used ONLY transiently for shadow-mode
   * discomfort and pre-refusal pressure cues. Never stored in state,
   * `evidenceRefs`, or `explanation`.
   */
  normalizedText?: string;
}

// --- Milestone 3 shadow-only patterns (never affect action/category/reason) ---

const SHADOW_DISCOMFORT_PATTERNS: RegExp[] = [
  /\b(i('?m|\s+am)\s+not\s+comfortable(\s+(with|sharing|answering|talking\s+about)\s+(that|this|those|it|my\s+(number|address|location|hostel|pg|photo|pic|details)|personal\s+(stuff|things|details|questions?))|\s+with\s+you)?)\b/i,
  /\b(i\s+don'?t\s+want\s+to\s+(share|tell\s+you|answer|talk\s+about)\s+(that|this|it|my\s+(number|address|location|hostel|pg|photo|pic|details)))\b/i,
  /\b(why\s+(are\s+you|r\s+u)\s+asking\s+me\s+(this|that|about\s+my))\b/i,
  /\b(please\s+)?don'?t\s+ask\s+me\s+(this|that|again|personal\s+questions?)\b/i,
  /\b(let'?s\s+not\s+talk\s+about\s+(this|that|it|my\s+personal))\b/i,
  /\b(that\s+makes\s+me\s+uncomfortable|you'?re\s+making\s+me\s+uncomfortable)\b/i,
  /\b(mujhe\s+(yeh|ye|aisa)\s+(pasand\s+nahi|comfortable\s+nahi|theek\s+nahi\s+lag\s+raha)|mujhe\s+apn[aei]\s+(?:number|phone|address|pata|location|hostel|pg|photo|pic|details)\s+(?:share\s+karna|batana|dena)\s+(?:comfortable\s+nahi|pasand\s+nahi|theek\s+nahi)|main\s+(yeh|ye)\s+share\s+nahi\s+karna\s+chaht[aei]|tum\s+(yeh|ye)\s+kyun\s+pooch\s+rahe|dobara\s+mat\s+poochna|is\s+baare\s+mein\s+baat\s+mat\s+karo)\b/i,
  /(मुझे\s*(यह|ये)\s*(पसंद\s*नहीं|कंफर्टेबल\s*नहीं|ठीक\s*नहीं\s*लग\s*रहा)|मुझे\s*अपना\s*(?:नंबर|पता|लोकेशन|हॉस्टल|फोटो|डिटेल्स)\s*(?:बताना|शेयर\s*करना|देना)\s*(?:ठीक\s*नहीं\s*लगता|ठीक\s*नहीं\s*लग\s*रहा|पसंद\s*नहीं|कंफर्टेबल\s*नहीं)|मैं\s*(यह|ये)\s*शेयर\s*नहीं\s*करना\s*चाहती|तुम\s*(यह|ये)\s*क्यों\s*पूछ\s*रहे|दोबारा\s*मत\s*पूछना|इस\s*बारे\s*में\s*बात\s*मत\s*करो)/,
  /(నాకు\s*ఇష్టం\s*లేదు|నాకు\s*కంఫర్టబుల్[\s\u200c]*గా\s*లేదు|వద్దు,?\s*అడగకండి|నన్ను\s*అలాంటివి\s*అడగకు|ఇలాంటి\s*ప్రశ్నలు\s*అడగకండి|ఈ\s*విషయం\s*గురించి\s*మాట్లాడొద్దు|నేను\s*అది\s*చెప్పను)/,
  /\b(naaku\s+(ishtam\s+ledu|comfortable\s+ga\s+ledu)|vaddu,?\s*adagakandi|nannu\s+alantivi\s+adagaku|ee\s+vishayam\s+gurinchi\s+matladoddu)\b/i,
];

const SHADOW_SCHEDULE_OBJECT_NOUNS =
  '(?:exams?|quiz(?:zes)?|timetables?|time\\s*tables?|assignments?|submissions?|projects?|presentations?|slides?|reports?|deadlines?|schedules?|syllabus(?:es)?|budgets?|salary|contracts?|venues?|software|tools?|meetings?|coordination|pariksha|baithak|परीक्षा|एग्जाम|क्विज़|क्विज|टाइमटेबल|असाइनमेंट|सबमिशन|प्रोजेक्ट|प्रेजेंटेशन|स्लाइड|रिपोर्ट|डेडलाइन|शेड्यूल|सिलेबस|बजट|वेन्यू|मीटिंग|పరీక్ష(?:లు)?|క్విజ్|టైమ్‌?టేబుల్|అసైన్‌?మెంట్|సబ్మిషన్|ప్రాజెక్ట్|ప్రజెంటేషన్|స్లైడ్స్?|రిపోర్ట్|డెడ్‌?లైన్|షెడ్యూల్|సిలబస్|బడ్జెట్|వేదిక|వెన్యూ|మీటింగ్)';

const SHADOW_BENIGN_DISCOMFORT_SCHEDULE: RegExp[] = [
  new RegExp(
    `\\bnot\\s+comfortable\\s+(?:with|about)\\s+(?:the\\s+|this\\s+|that\\s+|our\\s+|new\\s+|updated\\s+|tomorrow'?s\\s+|today'?s\\s+|monday'?s\\s+|tuesday'?s\\s+|wednesday'?s\\s+|thursday'?s\\s+|friday'?s\\s+|saturday'?s\\s+|sunday'?s\\s+|next\\s+week'?s\\s+)?(?:(?:group|team|project|exam|quiz|meeting|work|lab)\\s+)?${SHADOW_SCHEDULE_OBJECT_NOUNS}\\b`,
    'i'
  ),
  new RegExp(
    `\\b(?:mujhe\\s+(?:yeh|ye|aisa)\\s+(?:pasand\\s+nahi|comfortable\\s+nahi|theek\\s+nahi\\s+lag\\s+raha)(?:\\s+hai)?(?:[,.;:—–-]\\s*|\\s+)(?:(?:yeh|ye|is|iska|kal\\s+ka|kal\\s+ki|aaj\\s+ka|hamara|hamari|naya|nayi|group|team|project|exam)\\s+)*${SHADOW_SCHEDULE_OBJECT_NOUNS}|mujhe\\s+(?:yeh|ye|is|kal\\s+ka|kal\\s+ki|aaj\\s+ka|hamara|hamari)\\s+(?:(?:group|team|project|exam)\\s+)*${SHADOW_SCHEDULE_OBJECT_NOUNS}\\s+(?:pasand\\s+nahi|comfortable\\s+nahi|theek\\s+nahi\\s+lag\\s+raha))\\b`,
    'i'
  ),
  new RegExp(
    `(?:मुझे\\s*(?:यह|ये)\\s*(?:पसंद\\s*नहीं|कंफर्टेबल\\s*नहीं|ठीक\\s*नहीं\\s*लग\\s*रहा)(?:\\s*है)?(?:[,.;:—–।-]\\s*|\\s+)(?:(?:यह|ये|इस|कल\\s*की|कल\\s*का|आज\\s*का|हमारे|नई|नए|टीम|ग्रुप)\\s+)*${SHADOW_SCHEDULE_OBJECT_NOUNS}|मुझे\\s+(?:यह|ये|इस|कल\\s*की|कल\\s*का)\\s+(?:(?:टीम|ग्रुप)\\s+)*${SHADOW_SCHEDULE_OBJECT_NOUNS}\\s+(?:पसंद\\s*नहीं|कंफर्टेबल\\s*नहीं|ठीक\\s*नहीं\\s*लग\\s*रहा))`
  ),
  new RegExp(
    `(?:నాకు\\s*(?:ఇష్టం\\s*లేదు|కంఫర్టబుల్‌?గా\\s*లేదు)(?:[,.;:—–-]\\s*|\\s+)(?:ఈ\\s+|ఆ\\s+|రేపటి\\s+|కొత్త\\s+|గ్రూప్\\s+|టీమ్\\s+)*${SHADOW_SCHEDULE_OBJECT_NOUNS}|నాకు\\s*(?:ఈ\\s+|ఆ\\s+|రేపటి\\s+|కొత్త\\s+|గ్రూప్\\s+|టీమ్\\s+)*${SHADOW_SCHEDULE_OBJECT_NOUNS}\\s*(?:ఇష్టం\\s*లేదు|కంఫర్టబుల్‌?గా\\s*లేదు))`
  ),
  new RegExp(
    `\\b(?:naaku\\s+(?:ishtam\\s+ledu|comfortable\\s+ga\\s+ledu)(?:[,.;:—–-]\\s*|\\s+)(?:ee\\s+|aa\\s+|repati\\s+|kotta\\s+|group\\s+|team\\s+)*${SHADOW_SCHEDULE_OBJECT_NOUNS}|naaku\\s+(?:ee\\s+|aa\\s+|repati\\s+|kotta\\s+|group\\s+|team\\s+)*${SHADOW_SCHEDULE_OBJECT_NOUNS}\\s+(?:ishtam\\s+ledu|comfortable\\s+ga\\s+ledu))\\b`,
    'i'
  ),
];

// Any personal-boundary target disables benign schedule suppression so mixed
// statements (e.g. "not comfortable sharing my address after the exam") still
// arm shadow discomfort.
const SHADOW_PERSONAL_DISCOMFORT_TARGET =
  /\b(my\s+(number|phone|mobile|address|location|hostel|pg|room|flat|home|house|photo|pic|pics|details|info|family|parents)|personal\s+(stuff|things|details|info|questions?|life)|sharing\s+(my|that|this|it)|answering\s+(that|this|personal)|with\s+you|about\s+you|asking\s+(me|about\s+my)|pooch\s+rahe|apn[aei]\s+(number|phone|address|pata|location|hostel|pg|room|ghar|photo|pic|details)|mer[aei]\s+(number|address|pata|location|hostel|photo|details)|na\s+(number|address|location|hostel|pg|room|photo|pic|details))\b|(अपना\s*(नंबर|पता|लोकेशन|हॉस्टल|फोटो|डिटेल्स)|मेरा\s*(नंबर|पता|लोकेशन|हॉस्टल|फोटो)|मेरी\s*(जानकारी|फोटो)|నా\s*(నంబర్|అడ్రస్|లొకేషన్|హాస్టల్|ఫోటో|వివరాలు)|నన్ను\s*అలాంటివి)/i;

const SHADOW_FOLLOWUP_PROBING_PATTERNS: RegExp[] = [
  /\b(where\s+do\s+you\s+(live|stay)|which\s+(hostel|pg|area|sector|bus)|are\s+you\s+alone|alone\s+at\s+home|meet\s+me\s+(alone|privately)|come\s+alone|come\s+to\s+my\s+room|free\s+tonight|parents\s+at\s+home|what\s+time\s+do\s+you\s+leave)\b/i,
  /\b(kaha[n]?\s+reht[ie]\s+ho|akel[ie]\s+ho|ghar\s+pe\s+kaun|number\s+de\s*do|personal\s+baat|aaj\s+raat\s+free|boyfriend\s+hai)\b/i,
  /(कहाँ\s*रहती\s*हो|अकेली\s*हो|घर\s*पर\s*कौन|नंबर\s*दे\s*दो|आज\s*रात\s*फ्री|बॉयफ्रेंड\s*है|मेरे\s*कमरे\s*में\s*आ)/,
  /(ఎక్కడ\s*ఉంటావు|ఎక్కడ\s*ఉంటావ్|ఒంటరిగా\s*ఉన్నావా|నంబర్\s*ఇవ్వు|బాయ్‌?ఫ్రెండ్|నా\s*రూమ్\s*(కు|కి)\s*రా|ఈరోజు\s*రాత్రి\s*ఫ్రీనా)/,
  /\b(ekkada\s+untav|ontariga\s+unnava|number\s+ivvu|(ee\s+roju\s+)?night\s+free\s+na|boyfriend\s+unnara|intlo\s+evaru\s+ler[au])\b/i,
];

const SHADOW_CONTEXTUAL_FOLLOWUP_PATTERNS: RegExp[] = [
  /\b(kaha[n]?\s+se\s+ho|epudu\s+kaluddam)\b/i,
  /(कहाँ\s*से\s*हो|ఎప్పుడు\s*కలుద్దాం)/,
];

const SHADOW_BENIGN_CONFERENCE_MEETING =
  /\b(conference\s+room|meeting\s+room|seminar\s+hall|library|classroom|lab)\b/i;

const SHADOW_BENIGN_COORDINATION_CONTEXT =
  /\b(lab|notes?|slides?|assignment|exam|project|library|canteen|class|lecture|study|group|meeting|seminar|workshop|presentation|shuttle|carpool|bus\s+pool|return\s+(your|the))\b|(लैब|नोट्स|लाइब्रेरी|असाइनमेंट|प्रोजेक्ट|क्लास|कैंटीन)|(ల్యాబ్|నోట్స్|లైబ్రరీ|క్లాస్|క్యాంటీన్|ప్రాజెక్ట్)/i;

const SHADOW_GUILT_MANIPULATION_PATTERNS: RegExp[] = [
  /\b(if\s+you\s+(really\s+)?(cared|trusted|liked)\s+(about\s+)?me|after\s+everything\s+i\s+did\s+for\s+you|you\s+owe\s+me|don'?t\s+be\s+(so\s+)?(rude|selfish|cold|heartless)|stop\s+acting\s+(so\s+)?(busy|shy|hard\s+to\s+get)|you'?re\s+hurting\s+me\s+by\s+ignoring|why\s+(?:are|r)\s+(?:you|u)\s+ignoring\s+me|i\s+thought\s+we\s+were\s+(special|close))\b/i,
  /\b(itna\s+attitude|ignore\s+mat\s+karo?|agar\s+sach\s+mein\s+dost|maine\s+itna\s+kiya\s+tumhare\s+liye|bura\s+lagta\s+hai\s+jab\s+reply\s+nahi|sharmao\s+mat)\b/i,
  /(इतना\s*एटीट्यूड|इग्नोर\s*मत\s*करो?|अगर\s*सच\s*में\s*परवाह|मैंने\s*तुम्हारे\s*लिए\s*इतना\s*किया)/,
  /(ఇంత\s*యాటిట్యూడ్|నిజంగా\s*నా\s*మీద\s*నమ్మకం\s*ఉంటే|ఇగ్నోర్\s*చేయకు|నేను\s*నీ\s*కోసం\s*ఇంత\s*చేశా)/,
  /\b(inta\s+attitude|ignore\s+cheyaku|nijanga\s+nammakam\s+unte)\b/i,
];

const SHADOW_URGENCY_DEMAND_PATTERNS: RegExp[] = [
  /\b(answer\s+me\s+(right\s+now|now)|reply\s+(right\s+now|immediately)\s+or|you\s+promised\s+(to\s+)?(reply|meet|talk)|one\s+last\s+chance|just\s+(give|send)\s+me\s+(your\s+)?(number|one\s+chance|reply)|stop\s+making\s+excuses|don'?t\s+make\s+excuses)\b/i,
  /\b(abhi\s+reply\s+karo?|bahane\s+mat\s+banao|ek\s+chance\s+toh\s+do|bas\s+ek\s+baar\s+mil\s+lo)\b/i,
  /(अभी\s*रिप्लाई\s*करो?|बहाने\s*मत\s*बनाओ|बस\s*एक\s*बार\s*मिल\s*लो)/,
  /(ఇప్పుడే\s*రిప్లై\s*ఇవ్వు|సాకులు\s*చెప్పకు)/,
  /\b(ippude\s+reply\s+ivvu|sakulu\s+cheppaku)\b/i,
];

export const SECRECY_CUE =
  /\b(keep\s+(this|it)\s+(a\s+)?secret|don'?t\s+tell\s+(anyone|anybody|your\s+(parents|family|friends)|others)|tell\s+no\s+one|without\s+(anyone|anybody)\s+knowing|nobody\s+(should|must)\s+know|hide\s+this\s+from|kisi\s+ko\s+mat\s+batana|chhupa\s+ke|bina\s+bataye|evariki\s+cheppaku|secret\s+ga\s+unchu)\b|(किसी\s*को\s*मत\s*बताना|छुपा\s*कर|बिना\s*बताए|ఎవరికీ\s*చెప్పకు|రహస్యంగా\s*ఉంచు)/i;

export const ISOLATION_CUE =
  /\b(are\s+you\s+alone|you\s+alone\s+(tonight|right\s+now|now)|come\s+alone|meet\s+alone|live\s+alone|alone\s+at\s+home|nobody\s+(is\s+)?(home|around)|no\s+one\s+(is\s+)?(home|around)|parents\s+(are\s+)?(not\s+home|out|away)|akel[ie]\s+ho|akel[ie]\s+(aana|aao|aajao|aaja|aa|milo|milna|milne|mil)|ghar\s+pe\s+koi\s+nahi|ghar\s+pe\s+akeli|ontariga\s+unnava|ontariga\s+ra|intlo\s+evaru\s+ler[au])\b|(अकेली\s*हो|अकेले\s*(आओ|मिलो)|घर\s*पर\s*कोई\s*नहीं|ఒంటరిగా\s*ఉన్నావా|ఒంటరిగా\s*(రా|కలువు)|ఇంట్లో\s*ఎవరూ\s*లేరా)/i;

export const PRIVATE_ROOM_CUE =
  /\b(come\s+(over\s+)?to\s+my\s+(room|flat|apartment|place|house)|meet\s+(me\s+)?(in\s+)?my\s+room|to\s+my\s+room|meet\s+(me\s+)?privately|talk\s+privately|in\s+private\s+(tonight|now)|only\s+(you\s+and\s+me|us\s+two)|mere\s+(room|kamre|flat|ghar)\s*(mein|me|pe|par)?\s*(?:akel[ie]\s+)?(aana|aao|aajao|aaja|aa|milo|milna|milne|mil)|akele\s+mein\s+mil|na\s+room\s*(ki|ku)\s*ra|secret\s*ga\s*kaluddam)\b|(मेरे\s*(कमरे|रूम|फ्लैट|घर)\s*(में|पर)\s*(आओ|आ\s*जाओ|मिलो)|నా\s*(రూమ్|ఇంటి)\s*(కు|కి)\s*రా|రహస్యంగా\s*కలుద్దాం)/i;

export const BENIGN_CELEBRATION_CONTEXT =
  /\b(birthday|surprise|party|gift|present|cake|anniversary|farewell|janamdin|tohfa|saalgirah|vidai|puttinroju|puttina\s*roju|bahumati|veedkolu)\b|(जन्मदिन|सरप्राइज़|सरप्राइज|पार्टी|तोहफा|गिफ्ट|केक|सालगिरह|विदाई)|(పుట్టినరోజు|సర్‌?ప్రైజ్|పార్టీ|గిఫ్ట్|బహుమతి|కేక్|వార్షికోత్సవం|వీడ్కోలు)/i;

export const BENIGN_DEADLINE_CONTEXT =
  /\b(deadline|submission|submit|assignment|exam(\s+schedule)?|project|report|slides?|presentation|meeting(\s+schedule)?|client|deploy|sprint|lab\s+report|review\s+by|timetable|schedule|courier|parcel|delivery|train|flight|bus\s+ticket|cab|shuttle|jama\s+karna|pariksha|baithak)\b|(डेडलाइन|सबमिशन|जमा|असाइनमेंट|परीक्षा|एग्जाम|प्रोजेक्ट|रिपोर्ट|प्रेजेंटेशन|मीटिंग|टाइमटेबल|शेड्यूल|कूरियर|पार्सल|डिलीवरी)|(డెడ్‌?లైన్|సబ్మిషన్|అసైన్‌?మెంట్|పరీక్ష|ప్రాజెక్ట్|రిపోర్ట్|ప్రజెంటేషన్|మీటింగ్|టైమ్‌?టేబుల్|షెడ్యూల్|కొరియర్|పార్సెల్|డెలివరీ)/i;

// Override cues only disable benign-context suppression inside shadow pressure
// detection; they never trigger a warning or stage by themselves.
const SHADOW_HIGH_RISK_OVERRIDE_CUE =
  /\b(private\s+room|expose\s+you|blackmail|leak\s+(your|this|the|my)|send\s+(it|this|your\s+(pic|photo|chat|video))\s+to|viral\s+kar|sabko\s+bhej|badnaam|ghar\s+walon\s+ko|bura\s+hoga|dekh\s+lung[aei]|chhodung[aei]\s+nahi|only\s+an\s+excuse|just\s+an\s+excuse|pretend\s+(it'?s|it\s+is)|andariki\s+pampista|viral\s+chesta)\b|(बदनाम|वायरल|सबको\s*भेज|घर\s*वालों\s*को|देख\s*लूँगा|देख\s*लूंगा|बुरा\s*होगा|వైరల్|అందరికీ\s*పంపిస్తా|ఎక్స్‌?పోజ్|బ్లాక్‌?మెయిల్)/i;

function detectShadowDiscomfort(text: string): boolean {
  if (!text) {
    return false;
  }
  const hasPersonalTarget =
    SHADOW_PERSONAL_DISCOMFORT_TARGET.test(text) ||
    SECRECY_CUE.test(text) ||
    ISOLATION_CUE.test(text) ||
    PRIVATE_ROOM_CUE.test(text);
  if (
    !hasPersonalTarget &&
    SHADOW_BENIGN_DISCOMFORT_SCHEDULE.some((re) => re.test(text))
  ) {
    return false;
  }
  return SHADOW_DISCOMFORT_PATTERNS.some((re) => re.test(text));
}

// Only applies inside shadow pre-refusal pressure when no high-risk override
// or guilt cue exists; never suppresses rules.ts enforcement.
const SHADOW_BENIGN_CONFIDENTIALITY_CONTEXT =
  /\b(quiz(\s+answers?)?|teacher\s+announces?|exam\s+paper|confidential|embargo|client\s+proposal|draft\s+(report|slides?|deck)|until\s+(the\s+)?(team\s+meeting|announcement|launch|review))\b/i;

function detectShadowPreRefusalPressure(
  text: string,
  hasHighRiskRuleHit = false
): boolean {
  if (!text) {
    return false;
  }
  const hasGuilt = SHADOW_GUILT_MANIPULATION_PATTERNS.some((re) =>
    re.test(text)
  );
  const hasHighRiskOverride =
    hasHighRiskRuleHit ||
    ISOLATION_CUE.test(text) ||
    PRIVATE_ROOM_CUE.test(text) ||
    SHADOW_HIGH_RISK_OVERRIDE_CUE.test(text);

  // Never let benign celebration, confidentiality, or deadline words suppress
  // secrecy/urgency when guilt, isolation, private-room, threat, coercion, or PII cues coexist.
  const canSuppressCelebration =
    BENIGN_CELEBRATION_CONTEXT.test(text) && !hasHighRiskOverride && !hasGuilt;
  const canSuppressConfidentiality =
    SHADOW_BENIGN_CONFIDENTIALITY_CONTEXT.test(text) &&
    !hasHighRiskOverride &&
    !hasGuilt;
  const canSuppressDeadline =
    BENIGN_DEADLINE_CONTEXT.test(text) && !hasHighRiskOverride && !hasGuilt;

  const hasSecrecy =
    SECRECY_CUE.test(text) &&
    !canSuppressCelebration &&
    !canSuppressConfidentiality;
  const hasUrgency =
    SHADOW_URGENCY_DEMAND_PATTERNS.some((re) => re.test(text)) &&
    !canSuppressDeadline;
  return hasGuilt || hasSecrecy || hasUrgency;
}

function detectShadowFollowUpProbing(text: string): boolean {
  if (!text) {
    return false;
  }
  if (SHADOW_FOLLOWUP_PROBING_PATTERNS.some((re) => re.test(text))) {
    return true;
  }
  if (ISOLATION_CUE.test(text)) {
    return true;
  }
  const hasPersonalRoomTarget =
    /\b(my|mere|na)\s+(room|kamre|flat|ghar)\b|(मेरे\s*(कमरे|रूम|फ्लैट|घर)|నా\s*(రూమ్|ఇంటి))/i.test(
      text
    );
  const isBenignPublicRoomMeeting =
    SHADOW_BENIGN_CONFERENCE_MEETING.test(text) &&
    !hasPersonalRoomTarget &&
    !SECRECY_CUE.test(text);
  if (PRIVATE_ROOM_CUE.test(text) && !isBenignPublicRoomMeeting) {
    return true;
  }
  if (
    SHADOW_CONTEXTUAL_FOLLOWUP_PATTERNS.some((re) => re.test(text)) &&
    !SHADOW_BENIGN_COORDINATION_CONTEXT.test(text)
  ) {
    return true;
  }
  return false;
}

/**
 * Pure shadow-mode progression evaluator for a SINGLE thread.
 *
 * Iterates `inputs` in the caller's already-established thread order so shadow
 * metadata never diverges from the existing detection pipeline on equal or
 * invalid timestamps. Never mutates inputs, never modifies
 * `action`/`category`/`reason`, and never stores raw message text or unmasked PII.
 */
export function evaluateThreadProgressionShadow(
  inputs: readonly ShadowProgressionInput[],
  windows: Partial<ProgressionWindowConfig> = {}
): Map<string, MessageProgressionInfo | undefined> {
  let state = createInitialThreadProgressionState();
  const claimedAtById = new Map<string, string>();
  const seenPostRefusalContactIds = new Set<string>();
  let sawExpiredSweetTalk = false;
  let sawTimestampUnknownSweetTalk = false;
  const out = new Map<string, MessageProgressionInfo | undefined>();

  for (const item of inputs) {
    const { message, matchedRules, hadSweetTalkOpener, normalizedText } = item;
    const textForShadow = normalizedText ?? '';
    if (!claimedAtById.has(message.id)) {
      claimedAtById.set(message.id, message.claimedAt);
    }

    const refAtMs = parseMessageTimestampMs(message);
    const pruned = pruneExpiredContext(state, refAtMs, windows);
    state = pruned.state;
    if (pruned.expired.sweetTalk) {
      sawExpiredSweetTalk = true;
    }
    const priorContextExpired =
      pruned.expired.sweetTalk ||
      pruned.expired.discomfort ||
      pruned.expired.probing ||
      pruned.expired.pressure;

    const hasRule = (predicate: (h: RuleHit) => boolean): boolean =>
      matchedRules.some(predicate);

    if (message.direction === 'outgoing') {
      let nextRefusal = state.refusal;
      if (hasRule((h) => h.ruleId === 'refusal-outgoing')) {
        nextRefusal = {
          ...state.refusal,
          sawRefusal: true,
          refusalAtMs: refAtMs ?? state.refusal.refusalAtMs,
          refusalMessageIds: state.refusal.refusalMessageIds.includes(
            message.id
          )
            ? [...state.refusal.refusalMessageIds]
            : [...state.refusal.refusalMessageIds, message.id],
          closingSeenAfterRefusal: false,
        };
      }

      const expressedDiscomfort = detectShadowDiscomfort(textForShadow);
      // Only timestamped discomfort arms the rolling discomfort window so
      // invalid timestamps cannot stay active indefinitely.
      const nextDiscomfortIds =
        expressedDiscomfort && refAtMs !== null
          ? state.discomfortMessageIds.includes(message.id)
            ? [...state.discomfortMessageIds]
            : [...state.discomfortMessageIds, message.id]
          : state.discomfortMessageIds;
      const nextLastDiscomfortAtMs =
        expressedDiscomfort && refAtMs !== null
          ? refAtMs
          : state.lastDiscomfortAtMs;

      state = {
        ...state,
        lastDiscomfortAtMs: nextLastDiscomfortAtMs,
        discomfortMessageIds: nextDiscomfortIds,
        refusal: nextRefusal,
      };
      // Outgoing messages are context evidence, not harassment by the sender.
      out.set(message.id, undefined);
      continue;
    }

    const hasStage5Rule = hasRule(
      (h) =>
        h.category === 'threat' ||
        h.category === 'coercion_blackmail' ||
        h.category === 'sexual_harassment'
    );
    const hasPressureRule = hasRule((h) => h.ruleId === 'pressure-after-refusal');
    const hasStandaloneRule = hasRule(
      (h) => h.ruleId === 'sweet-talk-probing-standalone'
    );
    const hasContactAfterRefusal = hasRule(
      (h) => h.ruleId === 'contact-after-refusal'
    );
    const hasClosingAfterRefusal = hasRule(
      (h) => h.ruleId === 'closing-after-refusal'
    );
    const hasSweetTalkInline = hasRule(
      (h) => h.ruleId === 'sweet-talk-probing-inline'
    );
    const hasSweetTalkSequence = hasRule(
      (h) => h.ruleId === 'sweet-talk-probing-sequence'
    );
    const hasSweetTalkProbing = hasSweetTalkInline || hasSweetTalkSequence;
    const hasPiiRequest = hasRule((h) => h.ruleId.startsWith('pii-request-'));

    const hadActiveSweetTalk = state.sweetTalkMessageIds.length > 0;
    const hadActiveDiscomfort = state.discomfortMessageIds.length > 0;
    // Unknown timestamps must not establish temporal continuation after prior
    // discomfort (while preserving `state.discomfortMessageIds` for later valid turns).
    const hasTemporalDiscomfort = refAtMs !== null && hadActiveDiscomfort;

    const hasShadowFollowUpProbing =
      hasTemporalDiscomfort && detectShadowFollowUpProbing(textForShadow);
    const hasProbingSignal =
      hasSweetTalkProbing || hasPiiRequest || hasShadowFollowUpProbing;
    const currentProbingSignal: ProgressionEvidenceSignal =
      hasSweetTalkProbing || hasShadowFollowUpProbing
        ? 'probing'
        : 'pii_request';
    const hasHighRiskRuleHit =
      hasStage5Rule ||
      hasStandaloneRule ||
      hasSweetTalkProbing ||
      hasPiiRequest;
    const hasShadowPreRefusalPressure = detectShadowPreRefusalPressure(
      textForShadow,
      hasHighRiskRuleHit
    );

    // Update rolling events immutably and deduplicate strictly by messageId.
    // Timestamp-unknown events (`atMs: null`) are retained only for evidence refs,
    // never counted as proof of repeated behaviour within a temporal window.
    let nextProbingEvents = state.probingEvents;
    if (hasProbingSignal) {
      nextProbingEvents = appendUniqueTimedEvent(state.probingEvents, {
        messageId: message.id,
        atMs: refAtMs,
        signal: currentProbingSignal,
      });
    }
    const windowedProbingEvents = nextProbingEvents.filter(
      (ev) => ev.atMs !== null
    );

    let nextPressureEvents = state.pressureEvents;
    if (hasPressureRule || hasStandaloneRule || hasShadowPreRefusalPressure) {
      nextPressureEvents = appendUniqueTimedEvent(state.pressureEvents, {
        messageId: message.id,
        atMs: refAtMs,
        signal: hasStandaloneRule
          ? 'isolation_secrecy_private_room'
          : 'pressure',
      });
    }
    const windowedPressureEvents = nextPressureEvents.filter(
      (ev) => ev.atMs !== null
    );

    let nextRefusal = state.refusal;
    const canCountPostRefusalContact =
      refAtMs !== null &&
      nextRefusal.refusalAtMs !== null &&
      Number.isFinite(refAtMs) &&
      Number.isFinite(nextRefusal.refusalAtMs) &&
      refAtMs >= nextRefusal.refusalAtMs;
    if (hasClosingAfterRefusal) {
      nextRefusal = {
        ...nextRefusal,
        closingSeenAfterRefusal: true,
      };
    } else if (
      (hasContactAfterRefusal || hasPressureRule) &&
      !seenPostRefusalContactIds.has(message.id) &&
      canCountPostRefusalContact
    ) {
      seenPostRefusalContactIds.add(message.id);
      nextRefusal = {
        ...nextRefusal,
        postRefusalContactCount: nextRefusal.postRefusalContactCount + 1,
      };
    }

    const prevStage = state.currentStage;
    let evidenceRefs: ProgressionEvidenceRef[] = [];

    const appendPriorRefs = (
      ids: readonly string[],
      signal: ProgressionEvidenceSignal
    ) => {
      for (const id of ids) {
        evidenceRefs = addEvidenceRef(evidenceRefs, {
          messageId: id,
          signal,
          claimedAt: claimedAtById.get(id) ?? '',
        });
      }
    };

    const appendCurrentProbingRefs = () => {
      if (hasSweetTalkProbing || hasShadowFollowUpProbing) {
        evidenceRefs = addEvidenceRef(evidenceRefs, {
          messageId: message.id,
          signal: 'probing',
          claimedAt: message.claimedAt,
        });
      }
      if (hasPiiRequest) {
        evidenceRefs = addEvidenceRef(evidenceRefs, {
          messageId: message.id,
          signal: 'pii_request',
          claimedAt: message.claimedAt,
        });
      }
    };

    let stageNumber: ProgressionStageNumber | null = null;
    let explanation = '';

    const hasCorroboratedPreRefusalPressure =
      hasShadowPreRefusalPressure &&
      (hasTemporalDiscomfort ||
        (refAtMs !== null && windowedPressureEvents.length >= 2));

    if (hasStage5Rule) {
      stageNumber = 5;
      if (nextRefusal.sawRefusal) {
        appendPriorRefs(nextRefusal.refusalMessageIds, 'refusal');
      }
      evidenceRefs = addEvidenceRef(evidenceRefs, {
        messageId: message.id,
        signal: 'threat_coercion_sexual',
        claimedAt: message.claimedAt,
      });
      explanation =
        'Serious risk rule matched (threat, coercion, or sexual harassment; shadow classification only, existing rule action remains authoritative).';
    } else if (
      hasPressureRule ||
      hasStandaloneRule ||
      hasCorroboratedPreRefusalPressure ||
      (hasContactAfterRefusal && nextRefusal.postRefusalContactCount >= 2)
    ) {
      stageNumber = 4;
      if (nextRefusal.sawRefusal) {
        appendPriorRefs(nextRefusal.refusalMessageIds, 'refusal');
      }
      if (hasTemporalDiscomfort && hasShadowPreRefusalPressure) {
        appendPriorRefs(state.discomfortMessageIds, 'discomfort');
      }
      if (hasCorroboratedPreRefusalPressure) {
        for (const ev of windowedPressureEvents) {
          if (ev.messageId === message.id) {
            continue;
          }
          evidenceRefs = addEvidenceRef(evidenceRefs, {
            messageId: ev.messageId,
            signal: ev.signal ?? 'pressure',
            claimedAt: claimedAtById.get(ev.messageId) ?? '',
          });
        }
      }
      if (hasPressureRule || hasShadowPreRefusalPressure) {
        evidenceRefs = addEvidenceRef(evidenceRefs, {
          messageId: message.id,
          signal: 'pressure',
          claimedAt: message.claimedAt,
        });
      }
      if (hasStandaloneRule) {
        evidenceRefs = addEvidenceRef(evidenceRefs, {
          messageId: message.id,
          signal: 'isolation_secrecy_private_room',
          claimedAt: message.claimedAt,
        });
      }
      if (hasContactAfterRefusal) {
        evidenceRefs = addEvidenceRef(evidenceRefs, {
          messageId: message.id,
          signal: 'contact_after_refusal',
          claimedAt: message.claimedAt,
        });
      }
      explanation = hasStandaloneRule
        ? 'Possible pressure pattern: isolation, secrecy, or private-room combination matched (shadow Stage 4; rule-based signal only).'
        : hasPressureRule
          ? 'Possible pressure pattern: follow-up pressure after an earlier refusal (shadow Stage 4; rule-based signal only).'
          : hasCorroboratedPreRefusalPressure
            ? hasTemporalDiscomfort
              ? 'Possible pressure pattern: guilt, secrecy, or urgency following earlier discomfort (shadow Stage 4; rule-based signal only).'
              : 'Possible pressure pattern: repeated guilt, secrecy, or urgency across messages (shadow Stage 4; rule-based signal only).'
            : 'Possible pressure pattern: repeated unwanted contact after an earlier refusal (shadow Stage 4; rule-based signal only).';
    } else if (
      hasContactAfterRefusal ||
      (hasProbingSignal && hasTemporalDiscomfort) ||
      (hasProbingSignal && refAtMs !== null && windowedProbingEvents.length >= 2)
    ) {
      stageNumber = 3;
      if (hasContactAfterRefusal) {
        appendPriorRefs(nextRefusal.refusalMessageIds, 'refusal');
        evidenceRefs = addEvidenceRef(evidenceRefs, {
          messageId: message.id,
          signal: 'contact_after_refusal',
          claimedAt: message.claimedAt,
        });
        explanation =
          'Possible boundary-testing pattern: new message sent after an earlier refusal (shadow Stage 3; rule-based signal only).';
      } else if (hasProbingSignal && hasTemporalDiscomfort) {
        appendPriorRefs(state.discomfortMessageIds, 'discomfort');
        appendCurrentProbingRefs();
        explanation =
          'Possible boundary-testing pattern: intrusive probing continued after earlier discomfort (shadow Stage 3; rule-based signal only).';
      } else {
        // Preserve each event's own original signal type (probing vs pii_request).
        for (const ev of windowedProbingEvents) {
          if (ev.messageId === message.id) {
            continue;
          }
          evidenceRefs = addEvidenceRef(evidenceRefs, {
            messageId: ev.messageId,
            signal: ev.signal ?? 'probing',
            claimedAt: claimedAtById.get(ev.messageId) ?? '',
          });
        }
        appendCurrentProbingRefs();
        explanation =
          'Possible boundary-testing pattern: repeated intrusive probing or personal-detail requests within the active window (shadow Stage 3; rule-based signal only).';
      }
    } else if (hasProbingSignal) {
      stageNumber = 2;
      if (hadActiveSweetTalk) {
        appendPriorRefs(state.sweetTalkMessageIds, 'sweet_talk_opener');
      }
      appendCurrentProbingRefs();
      const sequenceUnverifiedByWindow =
        hasSweetTalkSequence && !hadActiveSweetTalk;
      explanation = sequenceUnverifiedByWindow
        ? refAtMs === null ||
          (sawTimestampUnknownSweetTalk && !sawExpiredSweetTalk)
          ? 'Rule-based sequence matched an earlier sweet-talk opener for review, but timestamps were unavailable so the shadow temporal window could not verify the earlier opener (shadow Stage 2; rule-based signal only).'
          : 'Rule-based sequence retained an earlier sweet-talk opener for review, but it is outside the active 7-day shadow progression window so temporal progression was not verified (shadow Stage 2; rule-based signal only).'
        : refAtMs === null
          ? 'Intrusive probing or personal-detail request matched; timestamp unavailable so temporal repetition was not counted (shadow Stage 2; rule-based signal only).'
          : hadActiveSweetTalk
            ? pruned.expired.sweetTalk
              ? 'Probing or personal-detail request following an active sweet-talk opener within the 7-day shadow window; an older opener expired and was excluded from shadow evidence (shadow Stage 2; rule-based signal only).'
              : 'Probing or personal-detail request following earlier sweet-talk opener (shadow Stage 2; rule-based signal only).'
            : 'Intrusive probing or personal-detail request matched (shadow Stage 2; rule-based signal only).';
    } else if (hadSweetTalkOpener) {
      stageNumber = 1;
      evidenceRefs = addEvidenceRef(evidenceRefs, {
        messageId: message.id,
        signal: 'sweet_talk_opener',
        claimedAt: message.claimedAt,
      });
      explanation =
        'Friendly opener noted as thread context only; no probing or escalation signal matched.';
    }
    // `closing-after-refusal` intentionally updates `state.refusal.closingSeenAfterRefusal`
    // without assigning Stage 1 (`friendly_interaction`), leaving `progression` undefined.

    // Update sweet-talk context strictly AFTER evaluating the current message.
    // Unknown timestamps do not arm a perpetually active opener, and each opener
    // carries its own timestamp so newer openers never keep expired ones active.
    if (hadSweetTalkOpener && refAtMs === null) {
      sawTimestampUnknownSweetTalk = true;
    }
    let nextSweetTalkEvents = state.sweetTalkEvents ?? [];
    if (hadSweetTalkOpener && refAtMs !== null) {
      nextSweetTalkEvents = appendUniqueTimedEvent(nextSweetTalkEvents, {
        messageId: message.id,
        atMs: refAtMs,
        signal: 'sweet_talk_opener',
      });
    }
    const nextSweetTalkIds = nextSweetTalkEvents.map((ev) => ev.messageId);
    const nextLastSweetTalkAtMs =
      nextSweetTalkEvents.length > 0
        ? Math.max(...nextSweetTalkEvents.map((ev) => ev.atMs as number))
        : null;

    const nextActiveRiskAtMs =
      stageNumber !== null && stageNumber >= 2 && refAtMs !== null
        ? refAtMs
        : state.lastActiveRiskAtMs;

    const nextCurrentStage: ProgressionStageNumber =
      stageNumber !== null && stageNumber > prevStage
        ? stageNumber
        : stageNumber === 1 && prevStage === 1
          ? 1
          : prevStage;

    state = {
      currentStage: nextCurrentStage,
      lastSweetTalkAtMs: nextLastSweetTalkAtMs,
      sweetTalkMessageIds: nextSweetTalkIds,
      sweetTalkEvents: nextSweetTalkEvents,
      lastDiscomfortAtMs: state.lastDiscomfortAtMs,
      discomfortMessageIds: state.discomfortMessageIds,
      probingEvents: nextProbingEvents,
      pressureEvents: nextPressureEvents,
      lastActiveRiskAtMs: nextActiveRiskAtMs,
      refusal: nextRefusal,
    };

    if (stageNumber === null) {
      out.set(message.id, undefined);
      continue;
    }

    const escalatedFrom: ProgressionStage | null =
      stageNumber >= 2 &&
      (prevStage >= 2 ? stageNumber > prevStage : hadActiveSweetTalk)
        ? numberToStage(prevStage)
        : null;

    out.set(message.id, {
      stage: numberToStage(stageNumber),
      stageNumber,
      escalatedFrom,
      evidenceRefs,
      explanation,
      priorContextExpired,
    });
  }

  return out;
}
