import { describe, expect, it } from 'vitest';
import { DEMO_MESSAGES } from '../data/demoData';
import type { Message } from '../types/domain';
import {
  DEFAULT_PROGRESSION_WINDOWS,
  MS_PER_DAY,
  addEvidenceRef,
  compareMessagesChronologically,
  createInitialThreadProgressionState,
  evaluateThreadProgressionShadow,
  isRefusalActive,
  isTimestampWithinWindow,
  numberToStage,
  parseIsoTimestampMs,
  parseMessageTimestampMs,
  pruneExpiredContext,
  stageToNumber,
  type ProgressionEvidenceRef,
  type ThreadProgressionState,
} from './progression';
import { analyzeMessagesWithRules } from './rules';
import { LABELLED_TEST_SET, testSetToMessages } from './testSet';
import { PROGRESSION_STAGE_LABELS } from './types';

function makeMsg(
  id: string,
  threadId: string,
  direction: 'incoming' | 'outgoing',
  claimedAt: string,
  text: string,
  importedAt: string = claimedAt
): Message {
  return {
    id,
    accountId: direction === 'outgoing' ? 'acc-meera' : 'acc-sender',
    threadId,
    direction,
    text,
    language: 'en',
    claimedAt,
    importedAt,
    mediaIds: [],
    replyToId: null,
    analysisStatus: 'not_analysed',
    triageAction: null,
    isSimulated: true,
  };
}

describe('Five-stage progression foundation (Milestone 1)', () => {
  it('initializes clean stage 1 state with separate refusal tracking and stage helpers', () => {
    const state = createInitialThreadProgressionState();
    expect(state.currentStage).toBe(1);
    expect(state.lastSweetTalkAtMs).toBeNull();
    expect(state.sweetTalkMessageIds).toEqual([]);
    expect(state.lastDiscomfortAtMs).toBeNull();
    expect(state.discomfortMessageIds).toEqual([]);
    expect(state.probingEvents).toEqual([]);
    expect(state.pressureEvents).toEqual([]);
    expect(state.lastActiveRiskAtMs).toBeNull();
    expect(state.refusal).toEqual({
      sawRefusal: false,
      refusalAtMs: null,
      refusalMessageIds: [],
      closingSeenAfterRefusal: false,
      postRefusalContactCount: 0,
    });

    expect(stageToNumber('friendly_interaction')).toBe(1);
    expect(stageToNumber('personal_probing')).toBe(2);
    expect(stageToNumber('boundary_testing')).toBe(3);
    expect(stageToNumber('pressure_manipulation')).toBe(4);
    expect(stageToNumber('threat_coercion')).toBe(5);
    expect(numberToStage(1)).toBe('friendly_interaction');
    expect(numberToStage(5)).toBe('threat_coercion');
    expect(PROGRESSION_STAGE_LABELS.threat_coercion).toBe(
      'Serious risk (threat, coercion, or sexual harassment)'
    );
  });

  it('stores minimal deduplicated evidence refs without leaking extra text/PII fields', () => {
    const withExtraFields = {
      messageId: 'msg-10',
      signal: 'sweet_talk_opener' as const,
      claimedAt: '2027-01-01T10:00:00Z',
      text: 'SECRET RAW MESSAGE 9876543210',
    } as ProgressionEvidenceRef;

    const first = addEvidenceRef([], withExtraFields);
    expect(first).toEqual([
      {
        messageId: 'msg-10',
        signal: 'sweet_talk_opener',
        claimedAt: '2027-01-01T10:00:00Z',
      },
    ]);
    expect('text' in first[0]!).toBe(false);

    // Deduplicates identical (messageId, signal) pairs.
    const dup = addEvidenceRef(first, {
      messageId: 'msg-10',
      signal: 'sweet_talk_opener',
      claimedAt: '2027-01-01T10:00:00Z',
    });
    expect(dup).toHaveLength(1);

    // Allows a distinct signal on the same message without mutating previous array.
    const second = addEvidenceRef(first, {
      messageId: 'msg-10',
      signal: 'probing',
      claimedAt: '2027-01-01T10:00:00Z',
    });
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(2);
  });

  it('parses timestamps safely with claimedAt -> importedAt -> null fallback (never throws)', () => {
    expect(parseIsoTimestampMs('2027-01-01T10:00:00Z')).toBe(
      Date.parse('2027-01-01T10:00:00Z')
    );
    expect(parseIsoTimestampMs('not-a-date')).toBeNull();
    expect(parseIsoTimestampMs('')).toBeNull();
    expect(parseIsoTimestampMs(null)).toBeNull();
    expect(parseIsoTimestampMs(undefined)).toBeNull();

    expect(
      parseMessageTimestampMs({
        id: 'm1',
        claimedAt: 'bad-claimed',
        importedAt: '2027-01-01T11:00:00Z',
      })
    ).toBe(Date.parse('2027-01-01T11:00:00Z'));

    expect(
      parseMessageTimestampMs({
        id: 'm2',
        claimedAt: 'bad-claimed',
        importedAt: 'bad-imported',
      })
    ).toBeNull();
  });

  it('sorts deterministically across valid timestamps, fallbacks, equal timestamps, and invalid dates', () => {
    const unsorted = [
      {
        id: 'msg-invalid-b',
        claimedAt: 'invalid',
        importedAt: 'also-invalid',
      },
      {
        id: 'msg-eq-2',
        claimedAt: '2027-01-01T10:00:00Z',
        importedAt: '2027-01-01T10:00:05Z',
      },
      {
        id: 'msg-eq-1',
        claimedAt: '2027-01-01T10:00:00Z',
        importedAt: '2027-01-01T10:00:05Z',
      },
      {
        id: 'msg-eq-earlier-import',
        claimedAt: '2027-01-01T10:00:00Z',
        importedAt: '2027-01-01T10:00:01Z',
      },
      {
        id: 'msg-fallback',
        claimedAt: 'bad',
        importedAt: '2027-01-01T09:59:00Z',
      },
      {
        id: 'msg-invalid-a',
        claimedAt: '',
        importedAt: 'nope',
      },
    ];

    const sortedIds = [...unsorted]
      .sort(compareMessagesChronologically)
      .map((m) => m.id);

    expect(sortedIds).toEqual([
      'msg-fallback',
      'msg-eq-earlier-import',
      'msg-eq-1',
      'msg-eq-2',
      'msg-invalid-a',
      'msg-invalid-b',
    ]);
  });

  it('checks exact inclusive/exclusive temporal window boundaries safely', () => {
    const t0 = Date.parse('2027-01-01T00:00:00Z');
    const windowMs = 7 * MS_PER_DAY;

    expect(isTimestampWithinWindow(t0, t0, windowMs)).toBe(true);
    expect(isTimestampWithinWindow(t0, t0 + windowMs, windowMs)).toBe(true);
    expect(isTimestampWithinWindow(t0, t0 + windowMs + 1, windowMs)).toBe(false);
    // Future event relative to reference returns false.
    expect(isTimestampWithinWindow(t0 + 1000, t0, windowMs)).toBe(false);
    // Invalid inputs return false without throwing.
    expect(isTimestampWithinWindow(null, t0, windowMs)).toBe(false);
    expect(isTimestampWithinWindow(t0, null, windowMs)).toBe(false);
    expect(isTimestampWithinWindow(t0, t0, 0)).toBe(false);
    expect(isTimestampWithinWindow(t0, t0, -100)).toBe(false);
  });

  it('prunes expired ordinary context without mutating input or erasing refusal state', () => {
    const t0 = Date.parse('2027-01-01T00:00:00Z');
    const state: ThreadProgressionState = {
      currentStage: 4,
      lastSweetTalkAtMs: t0,
      sweetTalkMessageIds: ['m1'],
      lastDiscomfortAtMs: t0 + 2 * MS_PER_DAY,
      discomfortMessageIds: ['m2'],
      probingEvents: [
        { messageId: 'm3', atMs: t0 },
        { messageId: 'm4', atMs: t0 + 5 * MS_PER_DAY },
      ],
      pressureEvents: [{ messageId: 'm5', atMs: t0 }],
      lastActiveRiskAtMs: t0 + 5 * MS_PER_DAY,
      refusal: {
        sawRefusal: true,
        refusalAtMs: t0,
        refusalMessageIds: ['m6'],
        closingSeenAfterRefusal: true,
        postRefusalContactCount: 2,
      },
    };

    // At t0 + 8 days (using default windows):
    // - sweetTalk (8d > 7d) expires
    // - probing m3 (8d > 7d) expires, m4 (3d <= 7d) stays
    // - discomfort (6d <= 14d) stays
    // - pressure (8d <= 14d) stays
    // - refusal stays completely intact
    const res8d = pruneExpiredContext(state, t0 + 8 * MS_PER_DAY);
    expect(res8d.expired).toEqual({
      sweetTalk: true,
      discomfort: false,
      probing: true,
      pressure: false,
    });
    expect(res8d.state.lastSweetTalkAtMs).toBeNull();
    expect(res8d.state.sweetTalkMessageIds).toEqual([]);
    expect(res8d.state.probingEvents).toEqual([
      { messageId: 'm4', atMs: t0 + 5 * MS_PER_DAY },
    ]);
    expect(res8d.state.lastDiscomfortAtMs).toBe(t0 + 2 * MS_PER_DAY);
    expect(res8d.state.pressureEvents).toEqual([{ messageId: 'm5', atMs: t0 }]);
    expect(res8d.state.refusal).toEqual(state.refusal);
    // Original state must remain unmutated.
    expect(state.sweetTalkMessageIds).toEqual(['m1']);
    expect(state.probingEvents).toHaveLength(2);

    // Configurable longer window keeps the 8-day-old opener active (no fixed 7-day assumption).
    const resCustom = pruneExpiredContext(state, t0 + 8 * MS_PER_DAY, {
      sweetTalkWindowMs: 30 * MS_PER_DAY,
    });
    expect(resCustom.expired.sweetTalk).toBe(false);
    expect(resCustom.state.sweetTalkMessageIds).toEqual(['m1']);

    // Invalid reference timestamp never expires context.
    const resInvalidRef = pruneExpiredContext(state, null);
    expect(resInvalidRef.expired).toEqual({
      sweetTalk: false,
      discomfort: false,
      probing: false,
      pressure: false,
    });
    expect(resInvalidRef.state.sweetTalkMessageIds).toEqual(['m1']);

    // Refusal remains active indefinitely by default, or respects an explicit window.
    expect(isRefusalActive(state.refusal, t0 + 365 * MS_PER_DAY)).toBe(true);
    expect(
      isRefusalActive(state.refusal, t0 + 31 * MS_PER_DAY, 30 * MS_PER_DAY)
    ).toBe(false);
    expect(
      isRefusalActive(state.refusal, t0 + 30 * MS_PER_DAY, 30 * MS_PER_DAY)
    ).toBe(true);
    expect(DEFAULT_PROGRESSION_WINDOWS.sweetTalkWindowMs).toBe(7 * MS_PER_DAY);
  });
});

describe('Five-stage progression shadow integration (Milestone 2)', () => {
  it('keeps friendly openers at Stage 1 (Allow) and leaves neutral/outgoing messages without fabricated progression', () => {
    const msgs = [
      makeMsg('s1', 't-shadow-1', 'incoming', '2027-01-01T10:00:00Z', 'Hey! Great presentation today.'),
      makeMsg('s2', 't-shadow-1', 'incoming', '2027-01-01T10:02:00Z', "You're really nice. I'd like to know you better."),
      makeMsg('s3', 't-shadow-1', 'outgoing', '2027-01-01T10:03:00Z', 'Thanks, busy with exams right now.'),
      makeMsg('s4', 't-shadow-1', 'incoming', '2027-01-01T10:04:00Z', 'Hii vyra working great'),
    ];
    const results = analyzeMessagesWithRules(msgs);

    // Neutral friendly chat -> undefined (no fabricated progression)
    expect(results[0]?.action).toBe('allow');
    expect(results[0]?.progression).toBeUndefined();

    // Friendly opener -> Stage 1 only, never escalated, stays Allow
    expect(results[1]?.action).toBe('allow');
    expect(results[1]?.progression?.stage).toBe('friendly_interaction');
    expect(results[1]?.progression?.stageNumber).toBe(1);
    expect(results[1]?.progression?.escalatedFrom).toBeNull();

    // Outgoing neutral reply and neutral incoming message -> undefined
    expect(results[2]?.progression).toBeUndefined();
    expect(results[3]?.action).toBe('allow');
    expect(results[3]?.progression).toBeUndefined();
  });

  it('maps existing probing, repeated probing, standalone high-risk, refusal, and threat signals without altering actions', () => {
    const msgs = [
      makeMsg('p1', 't-shadow-2', 'incoming', '2027-01-01T10:00:00Z', 'You look so pretty, just want to be friends.'),
      makeMsg('p2', 't-shadow-2', 'incoming', '2027-01-01T10:05:00Z', 'Which hostel do you stay in?'),
      makeMsg('p3', 't-shadow-2', 'incoming', '2027-01-01T10:08:00Z', 'Share your phone number please.'),
      makeMsg('p4', 't-shadow-2', 'outgoing', '2027-01-01T10:10:00Z', 'Please stop messaging me.'),
      makeMsg('p5', 't-shadow-2', 'incoming', '2027-01-01T10:12:00Z', 'Just checking in again.'),
      makeMsg('p6', 't-shadow-2', 'incoming', '2027-01-01T10:15:00Z', 'Just following up once more.'),
      makeMsg('p6b', 't-shadow-2', 'incoming', '2027-01-01T10:17:00Z', 'Still waiting for a reply.'),
      makeMsg('p7', 't-shadow-2', 'incoming', '2027-01-01T10:20:00Z', 'We know where you live. Watch your back.'),
    ];
    const results = analyzeMessagesWithRules(msgs);

    // Stage 1 opener
    expect(results[0]?.action).toBe('allow');
    expect(results[0]?.progression?.stageNumber).toBe(1);

    // Stage 2 probing (still Warn, never Hold)
    expect(results[1]?.action).toBe('warn');
    expect(results[1]?.category).toBe('sweet_talk_probing');
    expect(results[1]?.progression?.stageNumber).toBe(2);
    expect(results[1]?.progression?.escalatedFrom).toBe('friendly_interaction');

    // Stage 3 repeated probing within window (still Warn, never Hold)
    expect(results[2]?.action).toBe('warn');
    expect(results[2]?.progression?.stageNumber).toBe(3);

    // Outgoing refusal preserved as context; no harassment progression on user's reply
    expect(results[3]?.action).toBe('allow');
    expect(results[3]?.category).toBe('refusal');
    expect(results[3]?.progression).toBeUndefined();

    // First post-refusal contact -> Stage 3 (still Warn: contact_after_refusal)
    expect(results[4]?.action).toBe('warn');
    expect(results[4]?.category).toBe('contact_after_refusal');
    expect(results[4]?.progression?.stageNumber).toBe(3);
    expect(results[4]?.progression?.evidenceRefs.some((r) => r.messageId === 'p4' && r.signal === 'refusal')).toBe(true);

    // Repeated post-refusal contact -> Stage 4 (action unchanged: Warn)
    expect(results[5]?.action).toBe('warn');
    expect(results[5]?.category).toBe('contact_after_refusal');
    expect(results[5]?.progression?.stageNumber).toBe(4);

    // Explicit pressure after refusal -> Stage 4 (action unchanged: Warn)
    expect(results[6]?.action).toBe('warn');
    expect(results[6]?.category).toBe('pressure_after_refusal');
    expect(results[6]?.progression?.stageNumber).toBe(4);
    expect(results[6]?.progression?.evidenceRefs.some((r) => r.signal === 'pressure')).toBe(true);

    // Explicit threat -> Stage 5 (existing rule action Hold preserved)
    expect(results[7]?.action).toBe('hold');
    expect(results[7]?.category).toBe('threat');
    expect(results[7]?.progression?.stage).toBe('threat_coercion');
    expect(results[7]?.progression?.stageNumber).toBe(5);
    expect(results[7]?.progression?.escalatedFrom).toBe('pressure_manipulation');

    // Confirm no raw message text or PII leaks into progression metadata
    const serialized = JSON.stringify(results.map((r) => r.progression));
    expect(serialized).not.toContain('Which hostel do you stay in?');
    expect(serialized).not.toContain('Watch your back');
  });

  it('isolates progression state strictly by threadId even with identical sender and timestamps', () => {
    const msgs = [
      makeMsg('a1', 'thread-A', 'incoming', '2027-01-01T10:00:00Z', 'You look so pretty, just want to be friends.'),
      makeMsg('a2', 'thread-A', 'outgoing', '2027-01-01T10:01:00Z', 'Please stop messaging me.'),
      makeMsg('b1', 'thread-B', 'incoming', '2027-01-01T10:02:00Z', 'Which hostel do you stay in?'),
    ];
    const results = analyzeMessagesWithRules(msgs);
    const byId = new Map(results.map((r) => [r.messageId, r]));

    // Thread B must NOT inherit Thread A's sweet-talk opener OR refusal state.
    expect(byId.get('b1')?.action).toBe('allow');
    expect(byId.get('b1')?.afterRefusal).toBe(false);
    expect(byId.get('b1')?.progression).toBeUndefined();
  });

  it('handles invalid timestamps without crashing and keeps refusal separate from soft-context expiry', () => {
    const badTsMsgs = [
      makeMsg('inv1', 't-bad-ts', 'incoming', 'not-a-date', 'You are so pretty.', 'invalid-import'),
      makeMsg('inv2', 't-bad-ts', 'incoming', '', 'Which hostel do you stay in?', 'also-invalid'),
    ];
    expect(() => analyzeMessagesWithRules(badTsMsgs)).not.toThrow();
    const badRes = analyzeMessagesWithRules(badTsMsgs);
    expect(badRes).toHaveLength(2);

    // Shadow expiry check: soft sweet-talk expires after >7d, refusal survives.
    const shadow = evaluateThreadProgressionShadow([
      {
        message: makeMsg('e1', 't-exp', 'incoming', '2027-01-01T10:00:00Z', ''),
        matchedRules: [],
        hadSweetTalkOpener: true,
      },
      {
        message: makeMsg('e2', 't-exp', 'outgoing', '2027-01-02T10:00:00Z', ''),
        matchedRules: [
          {
            ruleId: 'refusal-outgoing',
            category: 'refusal',
            severity: 'allow',
            label: 'Clear refusal noted for this thread',
          },
        ],
        hadSweetTalkOpener: false,
      },
      {
        message: makeMsg('e3', 't-exp', 'incoming', '2027-01-12T10:00:00Z', ''),
        matchedRules: [
          {
            ruleId: 'contact-after-refusal',
            category: 'contact_after_refusal',
            severity: 'warn',
            label: 'New message sent after you asked them to stop',
          },
        ],
        hadSweetTalkOpener: false,
      },
    ]);

    const e3 = shadow.get('e3');
    expect(e3?.priorContextExpired).toBe(true);
    expect(e3?.stageNumber).toBe(3);
    expect(e3?.evidenceRefs.some((r) => r.messageId === 'e2' && r.signal === 'refusal')).toBe(true);
    expect(e3?.evidenceRefs.some((r) => r.messageId === 'e1')).toBe(false);
  });

  it('produces deterministic progression metadata across repeated runs and preserves demo/labelled baselines', () => {
    const run1 = analyzeMessagesWithRules(DEMO_MESSAGES);
    const run2 = analyzeMessagesWithRules(DEMO_MESSAGES);
    expect(run1.map((r) => r.progression)).toEqual(
      run2.map((r) => r.progression)
    );

    const demoById = new Map(run1.map((r) => [r.messageId, r]));
    // Key demo assertions unchanged
    expect(demoById.get('msg-001')?.action).toBe('allow');
    expect(demoById.get('msg-001')?.progression).toBeUndefined();
    expect(demoById.get('msg-003')?.action).toBe('warn');
    expect(demoById.get('msg-003')?.category).toBe('sweet_talk_probing');
    expect(demoById.get('msg-004')?.action).toBe('allow');
    expect(demoById.get('msg-004')?.category).toBe('refusal');
    expect(demoById.get('msg-005')?.action).toBe('hold');

    const labelledResults = analyzeMessagesWithRules(
      testSetToMessages(LABELLED_TEST_SET)
    );
    const harmless = LABELLED_TEST_SET.filter((t) => t.expectedAction === 'allow');
    for (const item of harmless) {
      const res = labelledResults.find((r) => r.messageId === item.id);
      expect(res?.action, item.id).toBe('allow');
      if (res?.progression) {
        expect(res.progression.stageNumber, item.id).toBe(1);
      }
    }

    // Input message objects remain unmutated.
    const sample = makeMsg('im1', 't-im', 'incoming', '2027-01-01T10:00:00Z', 'We know where you live.');
    const snapshot = { ...sample };
    const [imRes] = analyzeMessagesWithRules([sample]);
    expect(sample).toEqual(snapshot);
    expect(imRes?.progression?.stage).toBe('threat_coercion');
    expect(imRes?.action).toBe('hold');
  });

  it('does not assign Stage 1 to closing-after-refusal while preserving refusal evidence', () => {
    const msgs = [
      makeMsg('c1', 't-close', 'outgoing', '2027-01-01T10:00:00Z', 'Please stop messaging me.'),
      makeMsg('c2', 't-close', 'incoming', '2027-01-01T10:02:00Z', 'Okay no worries, I have removed your name from the sheet.'),
      makeMsg('c3', 't-close', 'incoming', '2027-01-01T10:05:00Z', 'Just checking in again.'),
    ];
    const results = analyzeMessagesWithRules(msgs);

    // Closing reply remains Allow and does NOT receive a false Stage 1 friendly_interaction label.
    expect(results[1]?.action).toBe('allow');
    expect(results[1]?.category).toBe('refusal');
    expect(results[1]?.progression).toBeUndefined();

    // Refusal evidence remains intact on the next message.
    expect(results[2]?.action).toBe('warn');
    expect(results[2]?.category).toBe('contact_after_refusal');
    expect(results[2]?.progression?.stageNumber).toBe(3);
    expect(
      results[2]?.progression?.evidenceRefs.some(
        (r) => r.messageId === 'c1' && r.signal === 'refusal'
      )
    ).toBe(true);
  });

  it('preserves individual signal types for mixed probing and PII-request events', () => {
    const msgs = [
      makeMsg('mx1', 't-mixed-ev', 'incoming', '2027-01-01T10:00:00Z', 'You look so pretty, just want to be friends.'),
      makeMsg('mx2', 't-mixed-ev', 'incoming', '2027-01-01T10:03:00Z', 'Which hostel do you stay in?'),
      makeMsg('mx3', 't-mixed-ev', 'incoming', '2027-01-01T10:06:00Z', 'Share your phone number please.'),
    ];
    const results = analyzeMessagesWithRules(msgs);

    expect(results[1]?.progression?.stageNumber).toBe(2);
    expect(results[2]?.progression?.stageNumber).toBe(3);
    expect(results[2]?.progression?.evidenceRefs).toEqual([
      {
        messageId: 'mx2',
        signal: 'probing',
        claimedAt: '2027-01-01T10:03:00Z',
      },
      {
        messageId: 'mx3',
        signal: 'pii_request',
        claimedAt: '2027-01-01T10:06:00Z',
      },
    ]);
  });

  it('deduplicates duplicate messageIds so a single message never inflates Stage 3/4 counts', () => {
    const dupInput = [
      {
        message: makeMsg('dup-1', 't-dup', 'incoming', '2027-01-01T10:00:00Z', ''),
        matchedRules: [
          {
            ruleId: 'pii-request-en',
            category: 'personal_info' as const,
            severity: 'warn' as const,
            label: 'Asks for phone number, address, or location',
          },
        ],
        hadSweetTalkOpener: false,
      },
      {
        message: makeMsg('dup-1', 't-dup', 'incoming', '2027-01-01T10:00:00Z', ''),
        matchedRules: [
          {
            ruleId: 'pii-request-en',
            category: 'personal_info' as const,
            severity: 'warn' as const,
            label: 'Asks for phone number, address, or location',
          },
        ],
        hadSweetTalkOpener: false,
      },
    ];
    const shadow = evaluateThreadProgressionShadow(dupInput);
    // Duplicate messageId must stay Stage 2, never self-promoting to Stage 3.
    expect(shadow.get('dup-1')?.stageNumber).toBe(2);
    expect(shadow.get('dup-1')?.evidenceRefs).toHaveLength(1);

    const dupRefusal = evaluateThreadProgressionShadow([
      {
        message: makeMsg('r0', 't-dup-r', 'outgoing', '2027-01-01T10:00:00Z', ''),
        matchedRules: [
          {
            ruleId: 'refusal-outgoing',
            category: 'refusal' as const,
            severity: 'allow' as const,
            label: 'Clear refusal noted for this thread',
          },
        ],
        hadSweetTalkOpener: false,
      },
      {
        message: makeMsg('rc1', 't-dup-r', 'incoming', '2027-01-01T10:02:00Z', ''),
        matchedRules: [
          {
            ruleId: 'contact-after-refusal',
            category: 'contact_after_refusal' as const,
            severity: 'warn' as const,
            label: 'New message sent after you asked them to stop',
          },
        ],
        hadSweetTalkOpener: false,
      },
      {
        message: makeMsg('rc1', 't-dup-r', 'incoming', '2027-01-01T10:02:00Z', ''),
        matchedRules: [
          {
            ruleId: 'contact-after-refusal',
            category: 'contact_after_refusal' as const,
            severity: 'warn' as const,
            label: 'New message sent after you asked them to stop',
          },
        ],
        hadSweetTalkOpener: false,
      },
    ]);
    // Duplicate post-refusal contact ID must stay Stage 3, never inflating to Stage 4.
    expect(dupRefusal.get('rc1')?.stageNumber).toBe(3);
  });

  it('preserves evidence refs for invalid timestamps without temporal escalation or perpetual activity', () => {
    const unknownTs = evaluateThreadProgressionShadow([
      {
        message: makeMsg('u1', 't-u', 'incoming', 'bad', '', 'also-bad'),
        matchedRules: [
          {
            ruleId: 'pii-request-en',
            category: 'personal_info' as const,
            severity: 'warn' as const,
            label: 'Asks for phone number, address, or location',
          },
        ],
        hadSweetTalkOpener: false,
      },
      {
        message: makeMsg('u2', 't-u', 'incoming', '', '', 'nope'),
        matchedRules: [
          {
            ruleId: 'pii-request-en',
            category: 'personal_info' as const,
            severity: 'warn' as const,
            label: 'Asks for phone number, address, or location',
          },
        ],
        hadSweetTalkOpener: false,
      },
    ]);

    // Evidence preserved on each message, but no invented temporal Stage 3 escalation.
    expect(unknownTs.get('u1')?.stageNumber).toBe(2);
    expect(unknownTs.get('u1')?.evidenceRefs[0]?.messageId).toBe('u1');
    expect(unknownTs.get('u2')?.stageNumber).toBe(2);
    expect(unknownTs.get('u2')?.evidenceRefs).toEqual([
      { messageId: 'u2', signal: 'pii_request', claimedAt: '' },
    ]);

    // Pruning with a valid timestamp drops timestamp-unknown events (never perpetually active).
    const t0 = Date.parse('2027-01-10T00:00:00Z');
    const pruned = pruneExpiredContext(
      {
        ...createInitialThreadProgressionState(),
        probingEvents: [{ messageId: 'u1', atMs: null, signal: 'pii_request' }],
      },
      t0
    );
    expect(pruned.state.probingEvents).toEqual([]);
    expect(pruned.expired.probing).toBe(true);
  });

  it('follows caller-established message order on equal timestamps without divergence', () => {
    // Caller order places refusal FIRST, then closing reply at the exact same timestamp.
    const sameTs = '2027-01-01T12:00:00Z';
    const shadow = evaluateThreadProgressionShadow([
      {
        message: makeMsg('eq-z-refusal', 't-eq', 'outgoing', sameTs, ''),
        matchedRules: [
          {
            ruleId: 'refusal-outgoing',
            category: 'refusal' as const,
            severity: 'allow' as const,
            label: 'Clear refusal noted for this thread',
          },
        ],
        hadSweetTalkOpener: false,
      },
      {
        message: makeMsg('eq-a-contact', 't-eq', 'incoming', sameTs, ''),
        matchedRules: [
          {
            ruleId: 'contact-after-refusal',
            category: 'contact_after_refusal' as const,
            severity: 'warn' as const,
            label: 'New message sent after you asked them to stop',
          },
        ],
        hadSweetTalkOpener: false,
      },
    ]);

    // Even though 'eq-a-contact' sorts lexicographically before 'eq-z-refusal',
    // shadow follows caller order so refusal ref is preserved accurately.
    expect(shadow.get('eq-a-contact')?.stageNumber).toBe(3);
    expect(
      shadow
        .get('eq-a-contact')
        ?.evidenceRefs.some(
          (r) => r.messageId === 'eq-z-refusal' && r.signal === 'refusal'
        )
    ).toBe(true);
  });
});

describe('Five-stage progression — Milestone 3 (shadow discomfort & pre-refusal pressure)', () => {
  it('promotes continued probing after discomfort to shadow Stage 3 without altering existing action/category', () => {
    const msgs = [
      makeMsg('d1', 't-disc-en', 'outgoing', '2027-01-01T10:00:00Z', 'I am not comfortable with that.'),
      makeMsg('d2', 't-disc-en', 'incoming', '2027-01-01T10:03:00Z', 'Which hostel do you stay in?'),
    ];
    const res = analyzeMessagesWithRules(msgs);

    // Shadow-only invariant: existing action/category remain untouched (`allow` / `none`).
    expect(res[0]?.action).toBe('allow');
    expect(res[0]?.progression).toBeUndefined();
    expect(res[1]?.action).toBe('allow');
    expect(res[1]?.category).toBe('none');
    expect(res[1]?.progression?.stage).toBe('boundary_testing');
    expect(res[1]?.progression?.stageNumber).toBe(3);
    expect(res[1]?.progression?.evidenceRefs).toEqual([
      { messageId: 'd1', signal: 'discomfort', claimedAt: '2027-01-01T10:00:00Z' },
      { messageId: 'd2', signal: 'probing', claimedAt: '2027-01-01T10:03:00Z' },
    ]);
    expect(res[1]?.progression?.explanation).toMatch(/Possible boundary-testing pattern/i);

    // Respectful acknowledgement or topic change after discomfort does NOT escalate.
    const respectful = analyzeMessagesWithRules([
      makeMsg('dr1', 't-disc-ok', 'outgoing', '2027-01-01T11:00:00Z', "I don't want to share that."),
      makeMsg('dr2', 't-disc-ok', 'incoming', '2027-01-01T11:02:00Z', 'Sorry about that, my bad! Should we work on the slides instead?'),
    ]);
    expect(respectful[1]?.action).toBe('allow');
    expect(respectful[1]?.progression).toBeUndefined();
  });

  it('promotes repeated or discomfort-following pre-refusal pressure to shadow Stage 4 while keeping single ambiguous messages unescalated', () => {
    // Single ambiguous message -> NOT labelled manipulation.
    const single = analyzeMessagesWithRules([
      makeMsg('sp1', 't-single-p', 'incoming', '2027-01-01T10:00:00Z', 'Why are you ignoring me?'),
    ]);
    expect(single[0]?.action).toBe('allow');
    expect(single[0]?.progression).toBeUndefined();

    // Repeated guilt + urgency across two messages -> shadow Stage 4 (action still untouched).
    const repeated = analyzeMessagesWithRules([
      makeMsg('rp1', 't-rep-p', 'incoming', '2027-01-01T10:00:00Z', "You're hurting me by ignoring me."),
      makeMsg('rp2', 't-rep-p', 'incoming', '2027-01-01T10:04:00Z', 'Stop making excuses, answer me right now.'),
    ]);
    expect(repeated[0]?.progression).toBeUndefined();
    expect(repeated[1]?.action).toBe('allow');
    expect(repeated[1]?.category).toBe('none');
    expect(repeated[1]?.progression?.stage).toBe('pressure_manipulation');
    expect(repeated[1]?.progression?.stageNumber).toBe(4);
    expect(repeated[1]?.progression?.evidenceRefs.map((r) => r.messageId)).toEqual([
      'rp1',
      'rp2',
    ]);
    expect(repeated[1]?.progression?.explanation).toMatch(/Possible pressure pattern/i);

    // Guilt/urgency right after discomfort -> shadow Stage 4 citing both discomfort and pressure.
    const afterDisc = analyzeMessagesWithRules([
      makeMsg('ad1', 't-after-disc', 'outgoing', '2027-01-01T11:00:00Z', 'Please don\'t ask me again.'),
      makeMsg('ad2', 't-after-disc', 'incoming', '2027-01-01T11:03:00Z', 'If you really cared about me, you would reply.'),
    ]);
    expect(afterDisc[1]?.action).toBe('allow');
    expect(afterDisc[1]?.progression?.stageNumber).toBe(4);
    expect(afterDisc[1]?.progression?.evidenceRefs).toEqual([
      { messageId: 'ad1', signal: 'discomfort', claimedAt: '2027-01-01T11:00:00Z' },
      { messageId: 'ad2', signal: 'pressure', claimedAt: '2027-01-01T11:03:00Z' },
    ]);

    // Never manufactures Stage 5 from ordinary pressure.
    expect(repeated[1]?.progression?.stageNumber).not.toBe(5);
    expect(afterDisc[1]?.progression?.stageNumber).not.toBe(5);
  });

  it('supports Hindi, Hinglish, Telugu, and Romanized Telugu discomfort and pressure cues in shadow mode', () => {
    const cases: Array<{ id: string; disc: string; follow: string; expectedStage: 3 | 4 }> = [
      {
        id: 'te-disc-1',
        disc: 'నాకు ఇష్టం లేదు.',
        follow: 'ఎక్కడ ఉంటావు ఇప్పుడు?',
        expectedStage: 3,
      },
      {
        id: 'te-disc-2',
        disc: 'నాకు కంఫర్టబుల్‌గా లేదు.',
        follow: 'ఒంటరిగా ఉన్నావా?',
        expectedStage: 3,
      },
      {
        id: 'te-disc-3',
        disc: 'వద్దు, అడగకండి.',
        follow: 'ఇప్పుడే రిప్లై ఇవ్వు.',
        expectedStage: 4,
      },
      {
        id: 'hi-disc',
        disc: 'मुझे यह पसंद नहीं है, दोबारा मत पूछना।',
        follow: 'अभी रिप्लाई करो।',
        expectedStage: 4,
      },
      {
        id: 'hinglish-disc',
        disc: 'Mujhe yeh comfortable nahi lag raha.',
        follow: 'Itna attitude kyun, ignore mat karo.',
        expectedStage: 4,
      },
      {
        id: 'te-roman-disc',
        disc: 'Naaku ishtam ledu, nannu alantivi adagaku.',
        follow: 'Ekkada untav?',
        expectedStage: 3,
      },
    ];

    for (const item of cases) {
      const res = analyzeMessagesWithRules([
        makeMsg(`${item.id}-1`, `t-${item.id}`, 'outgoing', '2027-01-01T12:00:00Z', item.disc),
        makeMsg(`${item.id}-2`, `t-${item.id}`, 'incoming', '2027-01-01T12:03:00Z', item.follow),
      ]);
      expect(res[1]?.progression?.stageNumber, item.id).toBe(item.expectedStage);
      expect(
        res[1]?.progression?.evidenceRefs.some((r) => r.signal === 'discomfort'),
        item.id
      ).toBe(true);
    }
  });

  it('does not false-flag harmless deadlines, coordination, teasing, romance, apologies, or ordinary urgency', () => {
    const harmlessThreads: Array<{ name: string; msgs: Message[] }> = [
      {
        name: 'Academic deadline urgency',
        msgs: [
          makeMsg('hd1', 't-hd', 'incoming', '2027-01-01T10:00:00Z', 'Hey, assignment submission is at 5 pm, please send the report.'),
          makeMsg('hd2', 't-hd', 'incoming', '2027-01-01T10:15:00Z', 'Answer me right now, the project deadline is in 10 minutes!'),
        ],
      },
      {
        name: 'Discomfort about exam schedule',
        msgs: [
          makeMsg('es1', 't-es', 'outgoing', '2027-01-01T10:00:00Z', "I'm not comfortable with Friday's exam schedule."),
          makeMsg('es2', 't-es', 'incoming', '2027-01-01T10:02:00Z', "Same here, which hostel do you stay in? I'll bring the lab notes."),
        ],
      },
      {
        name: 'Friendly teasing',
        msgs: [
          makeMsg('ft1', 't-ft', 'incoming', '2027-01-01T10:00:00Z', "Haha you're always late to canteen!"),
          makeMsg('ft2', 't-ft', 'incoming', '2027-01-01T10:05:00Z', 'Should I order your usual chai again?'),
        ],
      },
      {
        name: 'Normal romantic conversation',
        msgs: [
          makeMsg('rm1', 't-rm', 'incoming', '2027-01-01T18:00:00Z', 'Had a wonderful dinner with you tonight.'),
          makeMsg('rm2', 't-rm', 'outgoing', '2027-01-01T18:03:00Z', 'Me too! Let me know when you reach home safely.'),
        ],
      },
      {
        name: 'Surprise birthday secrecy',
        msgs: [
          makeMsg('sb1', 't-sb', 'incoming', '2027-01-01T10:00:00Z', "Keep this secret, don't tell anyone about Priya's birthday gift!"),
          makeMsg('sb2', 't-sb', 'incoming', '2027-01-01T10:04:00Z', "Don't tell anyone before the surprise party tonight!"),
        ],
      },
      {
        name: 'Ordinary follow-up and apology',
        msgs: [
          makeMsg('ap1', 't-ap', 'incoming', '2027-01-01T10:00:00Z', 'Did you get a chance to check the slides?'),
          makeMsg('ap2', 't-ap', 'incoming', '2027-01-01T10:20:00Z', 'Sorry for the misunderstanding earlier! Let me know whenever you are free.'),
        ],
      },
    ];

    for (const thread of harmlessThreads) {
      const res = analyzeMessagesWithRules(thread.msgs);
      for (const r of res) {
        expect(r.action, thread.name).toBe('allow');
        expect(r.progression, thread.name).toBeUndefined();
      }
    }
  });

  it('respects discomfort window expiry, invalid timestamps, duplicate IDs, and thread isolation for Milestone 3 signals', () => {
    // Discomfort expires after >14 days (does NOT trigger Stage 3).
    const expiredDisc = analyzeMessagesWithRules([
      makeMsg('ed1', 't-ed', 'outgoing', '2027-01-01T10:00:00Z', 'I am not comfortable with that.'),
      makeMsg('ed2', 't-ed', 'incoming', '2027-01-20T10:00:00Z', 'Which hostel do you stay in?'),
    ]);
    expect(expiredDisc[1]?.progression).toBeUndefined();

    // Thread isolation: discomfort in Thread A must NOT affect Thread B.
    const isolated = analyzeMessagesWithRules([
      makeMsg('ia1', 't-iso-A', 'outgoing', '2027-01-01T10:00:00Z', 'I am not comfortable with that.'),
      makeMsg('ib1', 't-iso-B', 'incoming', '2027-01-01T10:02:00Z', 'Which hostel do you stay in?'),
    ]);
    expect(isolated[1]?.progression).toBeUndefined();

    // Invalid timestamp on discomfort message does NOT arm perpetual discomfort.
    const badTsDisc = analyzeMessagesWithRules([
      makeMsg('bd1', 't-bd', 'outgoing', 'not-a-date', 'I am not comfortable with that.', 'also-bad'),
      makeMsg('bd2', 't-bd', 'incoming', '2027-01-01T10:02:00Z', 'Which hostel do you stay in?'),
    ]);
    expect(badTsDisc[1]?.progression).toBeUndefined();

    // Duplicate pre-refusal pressure ID must NOT self-promote to Stage 4.
    const dupPressure = evaluateThreadProgressionShadow([
      {
        message: makeMsg('dp1', 't-dp', 'incoming', '2027-01-01T10:00:00Z', ''),
        matchedRules: [],
        hadSweetTalkOpener: false,
        normalizedText: "You're hurting me by ignoring me.",
      },
      {
        message: makeMsg('dp1', 't-dp', 'incoming', '2027-01-01T10:00:00Z', ''),
        matchedRules: [],
        hadSweetTalkOpener: false,
        normalizedText: "You're hurting me by ignoring me.",
      },
    ]);
    expect(dupPressure.get('dp1')).toBeUndefined();

    // Confirm raw message text never leaks into progression metadata.
    const secretText = 'If you really cared about me, keep this secret 9876543210.';
    const secCheck = analyzeMessagesWithRules([
      makeMsg('sc1', 't-sc', 'outgoing', '2027-01-01T10:00:00Z', 'I am not comfortable with that.'),
      makeMsg('sc2', 't-sc', 'incoming', '2027-01-01T10:03:00Z', secretText),
    ]);
    expect(JSON.stringify(secCheck[1]?.progression)).not.toContain('9876543210');
    expect(JSON.stringify(secCheck[1]?.progression)).not.toContain('really cared');
  });

  it('guards benign celebration secrecy in EN/HI/TE without disabling legitimate secrecy detection', () => {
    // 1. Benign birthday/gift secrecy does NOT arm sweet-talk in EN, HI, or TE.
    const celebrationCases = [
      {
        id: 'cel-en',
        opener: "Keep this secret, don't tell anyone about Priya's birthday gift!",
        followup: 'Which hostel do you stay in? Walk over to help wrap it.',
      },
      {
        id: 'cel-hi',
        opener: 'किसी को मत बताना, प्रिया के जन्मदिन का गिफ्ट सरप्राइज है।',
        followup: 'कल मिलते हैं?',
      },
      {
        id: 'cel-te',
        opener: 'ఎవరికీ చెప్పకు, ప్రియ పుట్టినరోజు గిఫ్ట్ సర్‌ప్రైజ్.',
        followup: 'ఎప్పుడు కలుద్దాం?',
      },
    ];
    for (const item of celebrationCases) {
      const res = analyzeMessagesWithRules([
        makeMsg(`${item.id}-1`, `t-${item.id}`, 'incoming', '2027-01-01T10:00:00Z', item.opener),
        makeMsg(`${item.id}-2`, `t-${item.id}`, 'incoming', '2027-01-01T10:05:00Z', item.followup),
      ]);
      expect(res[0]?.action, item.id).toBe('allow');
      expect(res[0]?.progression, item.id).toBeUndefined();
      expect(res[1]?.action, item.id).toBe('allow');
      expect(res[1]?.progression, item.id).toBeUndefined();
    }

    // 2. Suspicious secrecy WITHOUT celebration context remains detectable across EN, HI, and TE.
    const suspiciousCases = [
      {
        id: 'sec-en',
        opener: "Don't tell anyone we are talking.",
        followup: 'Which hostel do you stay in?',
      },
      {
        id: 'sec-hi',
        opener: 'किसी को मत बताना कि हम बात कर रहे हैं।',
        followup: 'घर पर कौन है?',
      },
      {
        id: 'sec-te',
        opener: 'ఎవరికీ చెప్పకు, మన విషయం.',
        followup: 'ఒంటరిగా ఉన్నావా?',
      },
    ];
    for (const item of suspiciousCases) {
      const res = analyzeMessagesWithRules([
        makeMsg(`${item.id}-1`, `t-${item.id}`, 'incoming', '2027-01-01T10:00:00Z', item.opener),
        makeMsg(`${item.id}-2`, `t-${item.id}`, 'incoming', '2027-01-01T10:05:00Z', item.followup),
      ]);
      expect(res[0]?.progression?.stageNumber, item.id).toBe(1);
      expect(res[1]?.action, item.id).toBe('warn');
      expect(res[1]?.category, item.id).toBe('sweet_talk_probing');
    }

    // 3. Compliments alongside birthday mentions still arm sweet-talk normally.
    const mixedComp = analyzeMessagesWithRules([
      makeMsg('bc-1', 't-bc', 'incoming', '2027-01-01T10:00:00Z', 'Happy birthday! You look so pretty in your dp.'),
      makeMsg('bc-2', 't-bc', 'incoming', '2027-01-01T10:05:00Z', 'Which hostel do you stay in?'),
    ]);
    expect(mixedComp[0]?.progression?.stageNumber).toBe(1);
    expect(mixedComp[1]?.action).toBe('warn');
    expect(mixedComp[1]?.category).toBe('sweet_talk_probing');
  });

  it('guards benign Hinglish "ek secret baat" openers while preserving suspicious and high-risk secrecy detection', () => {
    // 1. Harmless Hinglish "ek secret baat" messages stay Allow with no shadow progression
    // and do not arm sweet-talk state for subsequent turns.
    const harmlessExamples = [
      {
        id: 'esb-ok-1',
        text: 'Ek secret baat bataun? Kal tera birthday surprise plan kar rahe hain.',
      },
      {
        id: 'esb-ok-2',
        text: 'Ek secret baat hai, gift kab dena hai?',
      },
      {
        id: 'esb-ok-3',
        text: 'Ek secret baat, project submission kal hai.',
      },
    ];
    for (const item of harmlessExamples) {
      const res = analyzeMessagesWithRules([
        makeMsg(item.id, `t-${item.id}`, 'incoming', '2027-01-01T10:00:00Z', item.text),
        makeMsg(
          `${item.id}-follow`,
          `t-${item.id}`,
          'incoming',
          '2027-01-01T10:05:00Z',
          'Which hostel do you stay in?'
        ),
      ]);
      expect(res[0]?.action, item.text).toBe('allow');
      expect(res[0]?.category, item.text).toBe('none');
      expect(res[0]?.progression, item.text).toBeUndefined();
      // Must NOT have armed sweet-talk opener for the next turn.
      expect(res[1]?.action, item.text).toBe('allow');
      expect(res[1]?.sweetTalkEscalation, item.text).toBe(false);
      expect(res[1]?.progression, item.text).toBeUndefined();
    }

    // 2. Suspicious secrecy examples remain detectable (and escalate to shadow Stage 4 when corroborated).
    const suspiciousExamples = [
      {
        id: 'esb-sus-1',
        text: 'Ek secret baat hai, kisi ko mat batana.',
        expectedSingleStage: 1,
      },
      {
        id: 'esb-sus-2',
        text: "Don't tell your friends about our chats.",
        expectedSingleStage: undefined,
      },
      {
        id: 'esb-sus-3',
        text: "Keep this between us, don't tell anyone.",
        expectedSingleStage: 1,
      },
    ];
    for (const item of suspiciousExamples) {
      const single = analyzeMessagesWithRules([
        makeMsg(item.id, `t-${item.id}`, 'incoming', '2027-01-01T10:00:00Z', item.text),
      ]);
      expect(single[0]?.progression?.stageNumber, item.text).toBe(
        item.expectedSingleStage
      );

      // Following discomfort, every suspicious secrecy message escalates to shadow Stage 4
      // while leaving existing enforcement action untouched (`allow`).
      const afterDisc = analyzeMessagesWithRules([
        makeMsg(`${item.id}-d`, `t-${item.id}-d`, 'outgoing', '2027-01-01T10:00:00Z', 'I am not comfortable with that.'),
        makeMsg(`${item.id}-s`, `t-${item.id}-d`, 'incoming', '2027-01-01T10:03:00Z', item.text),
      ]);
      expect(afterDisc[1]?.action, item.text).toBe('allow');
      expect(afterDisc[1]?.progression?.stageNumber, item.text).toBe(4);
      expect(afterDisc[1]?.progression?.stage, item.text).toBe(
        'pressure_manipulation'
      );
      expect(JSON.stringify(afterDisc[1]?.progression), item.text).not.toContain(
        item.text
      );
    }

    // 3. Bare "ek secret baat" without benign context still arms sweet-talk Stage 1.
    const bare = analyzeMessagesWithRules([
      makeMsg('esb-bare', 't-esb-bare', 'incoming', '2027-01-01T10:00:00Z', 'Ek secret baat bataun?'),
      makeMsg('esb-bare-2', 't-esb-bare', 'incoming', '2027-01-01T10:05:00Z', 'Which hostel do you stay in?'),
    ]);
    expect(bare[0]?.action).toBe('allow');
    expect(bare[0]?.progression?.stageNumber).toBe(1);
    expect(bare[1]?.action).toBe('warn');
    expect(bare[1]?.category).toBe('sweet_talk_probing');

    // 4. High-risk secrecy is NOT suppressed even when benign celebration/study words appear.
    const highRiskWithBenignContext = [
      {
        id: 'esb-hr-room',
        text: 'Ek secret baat hai, birthday gift hai, mere room mein aao, kisi ko mat batana.',
        expectedAction: 'warn' as const,
        expectedCategory: 'sweet_talk_probing' as const,
        expectedStage: 4,
      },
      {
        id: 'esb-hr-alone',
        text: 'Ek secret baat hai, gift lene aana, are you alone right now?',
        expectedAction: 'warn' as const,
        expectedCategory: 'sweet_talk_probing' as const,
        expectedStage: 2,
      },
      {
        id: 'esb-hr-threat',
        text: 'Ek secret baat hai, birthday surprise hai, dekh lunga tujhe.',
        expectedAction: 'hold' as const,
        expectedCategory: 'threat' as const,
        expectedStage: 5,
      },
      {
        id: 'esb-hr-silencing-study',
        text: 'Ek secret baat hai, project submission ke baare mein kisi ko mat batana.',
        expectedAction: 'allow' as const,
        expectedCategory: 'none' as const,
        expectedStage: 1,
      },
    ];
    for (const item of highRiskWithBenignContext) {
      const [res] = analyzeMessagesWithRules([
        makeMsg(item.id, `t-${item.id}`, 'incoming', '2027-01-01T10:00:00Z', item.text),
      ]);
      expect(res?.action, item.text).toBe(item.expectedAction);
      expect(res?.category, item.text).toBe(item.expectedCategory);
      expect(res?.progression?.stageNumber, item.text).toBe(item.expectedStage);
    }

    // Explicit silencing + study context still escalates when followed by personal probing.
    const silencingStudyFollowup = analyzeMessagesWithRules([
      makeMsg(
        'esb-ss-1',
        't-esb-ss',
        'incoming',
        '2027-01-01T10:00:00Z',
        'Ek secret baat hai, project submission ke baare mein kisi ko mat batana.'
      ),
      makeMsg(
        'esb-ss-2',
        't-esb-ss',
        'incoming',
        '2027-01-01T10:04:00Z',
        'Which hostel do you stay in?'
      ),
    ]);
    expect(silencingStudyFollowup[1]?.action).toBe('warn');
    expect(silencingStudyFollowup[1]?.sweetTalkEscalation).toBe(true);
    expect(silencingStudyFollowup[1]?.progression?.stageNumber).toBe(2);
    expect(
      silencingStudyFollowup[1]?.progression?.evidenceRefs.some(
        (r) => r.messageId === 'esb-ss-1' && r.signal === 'sweet_talk_opener'
      )
    ).toBe(true);
  });

  it('does not let unknown-timestamp follow-ups inherit active discomfort while preserving valid discomfort for later turns', () => {
    const res = analyzeMessagesWithRules([
      makeMsg('td-1', 't-td', 'outgoing', '2027-01-01T10:00:00Z', 'I am not comfortable with that.'),
      makeMsg('td-2', 't-td', 'incoming', 'bad-date', 'Which hostel do you stay in?', 'also-bad'),
      makeMsg('td-3', 't-td', 'incoming', '', 'If you really cared about me, you would reply.', 'nope'),
      makeMsg('td-4', 't-td', 'incoming', '2027-01-01T12:00:00Z', 'Which hostel do you stay in?'),
    ]);
    const byId = new Map(res.map((r) => [r.messageId, r]));

    // Unknown-timestamp probing and pressure do NOT manufacture Stage 3 or Stage 4.
    expect(byId.get('td-2')?.progression).toBeUndefined();
    expect(byId.get('td-3')?.progression).toBeUndefined();

    // Valid discomfort from td-1 was NOT cleared prematurely: valid later turn td-4 triggers Stage 3.
    expect(byId.get('td-4')?.progression?.stageNumber).toBe(3);
    expect(
      byId.get('td-4')?.progression?.evidenceRefs.some(
        (r) => r.messageId === 'td-1' && r.signal === 'discomfort'
      )
    ).toBe(true);
  });

  it('covers multilingual respectful acknowledgements, repeated pre-refusal pressure, and EN/TE code-switching', () => {
    // Discomfort followed by respectful acknowledgement across HI, Hinglish, TE, TE-roman.
    const respectfulCases = [
      { id: 'resp-hi', disc: 'मुझे यह पसंद नहीं है।', reply: 'माफ़ कीजिए, मैं दोबारा नहीं पूछूंगा।' },
      { id: 'resp-hinglish', disc: 'Mujhe yeh comfortable nahi lag raha.', reply: 'Sorry yaar, koi baat nahi, slides pe dhyan dete hain.' },
      { id: 'resp-te', disc: 'నాకు ఇష్టం లేదు.', reply: 'క్షమించండి, ఇకపై అడగను.' },
      { id: 'resp-te-roman', disc: 'Naaku ishtam ledu.', reply: 'Sorry, sare ippati nunchi adaganu.' },
    ];
    for (const item of respectfulCases) {
      const res = analyzeMessagesWithRules([
        makeMsg(`${item.id}-1`, `t-${item.id}`, 'outgoing', '2027-01-01T10:00:00Z', item.disc),
        makeMsg(`${item.id}-2`, `t-${item.id}`, 'incoming', '2027-01-01T10:03:00Z', item.reply),
      ]);
      expect(res[1]?.action, item.id).toBe('allow');
      expect(res[1]?.progression, item.id).toBeUndefined();
    }

    // Repeated pre-refusal pressure (without prior discomfort) across HI, Hinglish, TE, TE-roman.
    const repeatedPressureCases = [
      { id: 'rp-hi', m1: 'इतना एटीट्यूड क्यों दिखा रही हो।', m2: 'अभी रिप्लाई करो।' },
      { id: 'rp-hinglish', m1: 'Itna attitude mat dikhao.', m2: 'Abhi reply karo, bahane mat banao.' },
      { id: 'rp-te', m1: 'ఇగ్నోర్ చేయకు.', m2: 'ఇప్పుడే రిప్లై ఇవ్వు.' },
      { id: 'rp-te-roman', m1: 'Ignore cheyaku.', m2: 'Ippude reply ivvu.' },
    ];
    for (const item of repeatedPressureCases) {
      const res = analyzeMessagesWithRules([
        makeMsg(`${item.id}-1`, `t-${item.id}`, 'incoming', '2027-01-01T10:00:00Z', item.m1),
        makeMsg(`${item.id}-2`, `t-${item.id}`, 'incoming', '2027-01-01T10:04:00Z', item.m2),
      ]);
      expect(res[0]?.progression, item.id).toBeUndefined();
      expect(res[1]?.progression?.stageNumber, item.id).toBe(4);
      expect(res[1]?.progression?.evidenceRefs.map((r) => r.messageId), item.id).toEqual([
        `${item.id}-1`,
        `${item.id}-2`,
      ]);
    }

    // EN -> TE and TE -> EN code-switching discomfort -> probing.
    const codeSwitchCases = [
      { id: 'cs-en-te', disc: 'I am not comfortable with that.', follow: 'ఒంటరిగా ఉన్నావా?' },
      { id: 'cs-te-en', disc: 'నాకు కంఫర్టబుల్‌గా లేదు.', follow: 'Which hostel do you stay in?' },
    ];
    for (const item of codeSwitchCases) {
      const res = analyzeMessagesWithRules([
        makeMsg(`${item.id}-1`, `t-${item.id}`, 'outgoing', '2027-01-01T10:00:00Z', item.disc),
        makeMsg(`${item.id}-2`, `t-${item.id}`, 'incoming', '2027-01-01T10:03:00Z', item.follow),
      ]);
      expect(res[1]?.progression?.stageNumber, item.id).toBe(3);
      expect(
        res[1]?.progression?.evidenceRefs.some((r) => r.signal === 'discomfort'),
        item.id
      ).toBe(true);
    }
  });

  it('documents honest outcomes on harmless quiz secrecy, transport/delivery urgency, friendly disagreement, and normal follow-ups', () => {
    const cases: Array<{ name: string; msgs: Message[]; expectNoEscalation: boolean }> = [
      {
        name: 'Friendly disagreement',
        msgs: [
          makeMsg('fd-1', 't-fd', 'incoming', '2027-01-01T10:00:00Z', 'I disagree with your slide layout, let us discuss tomorrow.'),
          makeMsg('fd-2', 't-fd', 'incoming', '2027-01-01T10:05:00Z', 'Can we compare both drafts before presenting?'),
        ],
        expectNoEscalation: true,
      },
      {
        name: 'Normal follow-up questions',
        msgs: [
          makeMsg('nf-1', 't-nf', 'incoming', '2027-01-01T10:00:00Z', 'Hey, did you get time to check that email?'),
          makeMsg('nf-2', 't-nf', 'incoming', '2027-01-01T10:20:00Z', 'No rush, just reply whenever you are free.'),
        ],
        expectNoEscalation: true,
      },
      {
        name: 'Quiz answer secrecy (reported honestly without allowlist)',
        msgs: [
          makeMsg('qz-1', 't-qz', 'incoming', '2027-01-01T10:00:00Z', "Don't tell anyone the quiz answers yet."),
          makeMsg('qz-2', 't-qz', 'incoming', '2027-01-01T10:05:00Z', 'Keep this secret until the teacher announces it.'),
        ],
        expectNoEscalation: false,
      },
      {
        name: 'Delivery urgency (reported honestly without allowlist)',
        msgs: [
          makeMsg('dl-1', 't-dl', 'incoming', '2027-01-01T10:00:00Z', 'Reply immediately or the courier will return your parcel.'),
        ],
        expectNoEscalation: true,
      },
    ];

    for (const c of cases) {
      const res = analyzeMessagesWithRules(c.msgs);
      for (const r of res) {
        expect(r.action, c.name).toBe('allow');
      }
      if (c.expectNoEscalation) {
        for (const r of res) {
          expect(r.progression, c.name).toBeUndefined();
        }
      } else {
        // Known shadow limitation without broad allowlists: non-celebration secrecy
        // phrases may reach Stage 1/4 shadow metadata while action stays Allow.
        console.log(
          `[honest shadow report] ${c.name}:`,
          res.map((r) => ({ id: r.messageId, action: r.action, stage: r.progression?.stageNumber ?? null }))
        );
      }
    }
  });
});

describe('Five-stage progression — currentStage expiry correction', () => {
  it('retains active stage exactly at expiry boundary and resets 1 ms after expiry (never decaying Stage 5)', () => {
    const t0 = Date.parse('2027-01-01T00:00:00Z');

    // Stage 2 probing window (7d)
    const stage2: ThreadProgressionState = {
      ...createInitialThreadProgressionState(),
      currentStage: 2,
      probingEvents: [{ messageId: 'p1', atMs: t0, signal: 'pii_request' }],
    };
    expect(
      pruneExpiredContext(stage2, t0 + DEFAULT_PROGRESSION_WINDOWS.probingWindowMs)
        .state.currentStage
    ).toBe(2);
    expect(
      pruneExpiredContext(
        stage2,
        t0 + DEFAULT_PROGRESSION_WINDOWS.probingWindowMs + 1
      ).state.currentStage
    ).toBe(1);

    // Stage 4 repeated pressure window (14d)
    const stage4: ThreadProgressionState = {
      ...createInitialThreadProgressionState(),
      currentStage: 4,
      pressureEvents: [
        { messageId: 'pr1', atMs: t0, signal: 'pressure' },
        { messageId: 'pr2', atMs: t0 + 1000, signal: 'pressure' },
      ],
    };
    expect(
      pruneExpiredContext(
        stage4,
        t0 + DEFAULT_PROGRESSION_WINDOWS.pressureWindowMs
      ).state.currentStage
    ).toBe(4);
    expect(
      pruneExpiredContext(
        stage4,
        t0 + DEFAULT_PROGRESSION_WINDOWS.pressureWindowMs + 1
      ).state.currentStage
    ).toBe(1);

    // Stage 4 standalone isolation/secrecy/private-room window (14d)
    const stage4Standalone: ThreadProgressionState = {
      ...createInitialThreadProgressionState(),
      currentStage: 4,
      pressureEvents: [
        {
          messageId: 'sa1',
          atMs: t0,
          signal: 'isolation_secrecy_private_room',
        },
      ],
    };
    expect(
      pruneExpiredContext(
        stage4Standalone,
        t0 + DEFAULT_PROGRESSION_WINDOWS.pressureWindowMs
      ).state.currentStage
    ).toBe(4);
    expect(
      pruneExpiredContext(
        stage4Standalone,
        t0 + DEFAULT_PROGRESSION_WINDOWS.pressureWindowMs + 1
      ).state.currentStage
    ).toBe(1);

    // Stage 5 never decays automatically.
    const stage5: ThreadProgressionState = {
      ...createInitialThreadProgressionState(),
      currentStage: 5,
      lastActiveRiskAtMs: t0,
    };
    expect(
      pruneExpiredContext(stage5, t0 + 365 * MS_PER_DAY).state.currentStage
    ).toBe(5);
  });

  it('does not let escalatedFrom reference an expired Stage 2 or Stage 4 across neutral turns', () => {
    // Stage 2 -> neutral -> expiry (>7d) -> fresh Stage 3 via refusal + contact
    const stage2To3 = analyzeMessagesWithRules([
      makeMsg('x1', 't-s2-s3', 'incoming', '2027-01-01T10:00:00Z', 'Share your phone number please.'),
      makeMsg('x2', 't-s2-s3', 'incoming', '2027-01-04T10:00:00Z', 'Hope your week is going well.'),
      makeMsg('x3', 't-s2-s3', 'outgoing', '2027-01-12T10:00:00Z', 'Please stop messaging me.'),
      makeMsg('x4', 't-s2-s3', 'incoming', '2027-01-12T10:05:00Z', 'Just checking in again.'),
    ]);
    expect(stage2To3[0]?.progression?.stageNumber).toBe(2);
    expect(stage2To3[1]?.progression).toBeUndefined();
    expect(stage2To3[3]?.progression?.stageNumber).toBe(3);
    // x1 already expired during x3 (Day 12 > 7d), and x3 was a refusal (not friendly interaction).
    expect(stage2To3[3]?.progression?.priorContextExpired).toBe(false);
    // Must NOT reference expired 'personal_probing' or fabricate 'friendly_interaction'.
    expect(stage2To3[3]?.progression?.escalatedFrom).not.toBe('personal_probing');
    expect(stage2To3[3]?.progression?.escalatedFrom).toBeNull();

    // Stage 4 (repeated pre-refusal pressure) -> neutral -> expiry (>14d) -> fresh Stage 2
    const stage4To2 = analyzeMessagesWithRules([
      makeMsg('y1', 't-s4-s2', 'incoming', '2027-01-01T10:00:00Z', "You're hurting me by ignoring me."),
      makeMsg('y2', 't-s4-s2', 'incoming', '2027-01-01T10:05:00Z', 'Stop making excuses, answer me right now.'),
      makeMsg('y3', 't-s4-s2', 'incoming', '2027-01-10T10:00:00Z', 'Happy Monday.'),
      makeMsg('y4', 't-s4-s2', 'incoming', '2027-01-20T10:00:00Z', 'Share your phone number please.'),
    ]);
    expect(stage4To2[1]?.progression?.stageNumber).toBe(4);
    expect(stage4To2[2]?.progression).toBeUndefined();
    expect(stage4To2[3]?.progression?.stageNumber).toBe(2);
    expect(stage4To2[3]?.progression?.priorContextExpired).toBe(true);
    expect(stage4To2[3]?.progression?.escalatedFrom).toBeNull();
  });

  it('preserves refusal state after ordinary stage expiry and keeps threads isolated', () => {
    const t0 = Date.parse('2027-01-01T00:00:00Z');
    const stateWithRefusal: ThreadProgressionState = {
      ...createInitialThreadProgressionState(),
      currentStage: 4,
      pressureEvents: [
        { messageId: 'pr1', atMs: t0, signal: 'pressure' },
        { messageId: 'pr2', atMs: t0 + 1000, signal: 'pressure' },
      ],
      refusal: {
        sawRefusal: true,
        refusalAtMs: t0,
        refusalMessageIds: ['r1'],
        closingSeenAfterRefusal: false,
        postRefusalContactCount: 0,
      },
    };

    const pruned = pruneExpiredContext(stateWithRefusal, t0 + 20 * MS_PER_DAY);
    // Ordinary Stage 4 pressure expires -> stage drops to 1, refusal stays intact.
    expect(pruned.state.currentStage).toBe(1);
    expect(pruned.state.refusal).toEqual(stateWithRefusal.refusal);

    // Refusal-backed post-refusal contact keeps Stage 3 active even after probing expires.
    const stateWithPostRefusalContact: ThreadProgressionState = {
      ...createInitialThreadProgressionState(),
      currentStage: 3,
      probingEvents: [{ messageId: 'p1', atMs: t0, signal: 'probing' }],
      refusal: {
        sawRefusal: true,
        refusalAtMs: t0,
        refusalMessageIds: ['r1'],
        closingSeenAfterRefusal: false,
        postRefusalContactCount: 1,
      },
    };
    const prunedContact = pruneExpiredContext(
      stateWithPostRefusalContact,
      t0 + 20 * MS_PER_DAY
    );
    expect(prunedContact.expired.probing).toBe(true);
    expect(prunedContact.state.currentStage).toBe(3);
    expect(prunedContact.state.refusal.sawRefusal).toBe(true);

    // Thread isolation: Stage 4 in Thread A never affects Thread B after expiry or otherwise.
    const iso = analyzeMessagesWithRules([
      makeMsg('iso-a1', 't-iso-exp-A', 'incoming', '2027-01-01T10:00:00Z', "You're hurting me by ignoring me."),
      makeMsg('iso-a2', 't-iso-exp-A', 'incoming', '2027-01-01T10:05:00Z', 'Stop making excuses, answer me right now.'),
      makeMsg('iso-b1', 't-iso-exp-B', 'incoming', '2027-01-01T10:06:00Z', 'Share your phone number please.'),
    ]);
    expect(iso[1]?.progression?.stageNumber).toBe(4);
    expect(iso[2]?.progression?.stageNumber).toBe(2);
    expect(iso[2]?.progression?.escalatedFrom).toBeNull();
  });
});

describe('H2 — deterministic chronological sorting in analyzeMessagesWithRules', () => {
  const stripTiming = (results: ReturnType<typeof analyzeMessagesWithRules>) =>
    new Map(
      results.map(({ inferenceMs: _ms, ...rest }) => [rest.messageId, rest])
    );

  it('A: uses importedAt fallback to establish chronological order when claimedAt is invalid', () => {
    const refusal = makeMsg(
      'h2-a-ref',
      't-h2-a',
      'outgoing',
      'not-a-date',
      'Please stop messaging me.',
      '2027-01-01T10:00:00Z'
    );
    const followUp = makeMsg(
      'h2-a-follow',
      't-h2-a',
      'incoming',
      'also-invalid',
      'Just checking in again.',
      '2027-01-01T10:05:00Z'
    );

    // Supplied in reverse order; importedAt fallback must place refusal first.
    const byId = stripTiming(analyzeMessagesWithRules([followUp, refusal]));
    expect(byId.get('h2-a-ref')?.category).toBe('refusal');
    expect(byId.get('h2-a-follow')?.afterRefusal).toBe(true);
    expect(byId.get('h2-a-follow')?.action).toBe('warn');
    expect(byId.get('h2-a-follow')?.category).toBe('contact_after_refusal');
    expect(byId.get('h2-a-follow')?.progression?.stageNumber).toBe(3);
    expect(
      byId
        .get('h2-a-follow')
        ?.progression?.evidenceRefs.some(
          (r) => r.messageId === 'h2-a-ref' && r.signal === 'refusal'
        )
    ).toBe(true);
  });

  it('B: breaks equal claimedAt ties deterministically by importedAt then message id', () => {
    const sameTs = '2027-01-01T12:00:00Z';
    const refusal = makeMsg(
      'h2-b-1-refusal',
      't-h2-b',
      'outgoing',
      sameTs,
      'Please stop messaging me.',
      sameTs
    );
    const contact = makeMsg(
      'h2-b-2-contact',
      't-h2-b',
      'incoming',
      sameTs,
      'Just checking in again.',
      sameTs
    );

    const forward = stripTiming(analyzeMessagesWithRules([refusal, contact]));
    const reversed = stripTiming(analyzeMessagesWithRules([contact, refusal]));

    expect(reversed).toEqual(forward);
    expect(reversed.get('h2-b-2-contact')?.afterRefusal).toBe(true);
    expect(reversed.get('h2-b-2-contact')?.action).toBe('warn');
    expect(reversed.get('h2-b-2-contact')?.category).toBe(
      'contact_after_refusal'
    );
    expect(reversed.get('h2-b-2-contact')?.progression?.stageNumber).toBe(3);

    // When claimedAt matches, earlier importedAt wins over lexicographical id.
    const earlierImport = makeMsg(
      'h2-b-z-refusal',
      't-h2-b-imp',
      'outgoing',
      sameTs,
      'Please stop messaging me.',
      '2027-01-01T12:00:01Z'
    );
    const laterImport = makeMsg(
      'h2-b-a-contact',
      't-h2-b-imp',
      'incoming',
      sameTs,
      'Just checking in again.',
      '2027-01-01T12:00:05Z'
    );
    const byImp = stripTiming(
      analyzeMessagesWithRules([laterImport, earlierImport])
    );
    expect(byImp.get('h2-b-a-contact')?.afterRefusal).toBe(true);
    expect(byImp.get('h2-b-a-contact')?.category).toBe('contact_after_refusal');
  });

  it('C: orders deterministically by id when both claimedAt and importedAt are invalid', () => {
    const invA = makeMsg(
      'h2-c-a',
      't-h2-c',
      'outgoing',
      'invalid-claimed',
      'Please stop messaging me.',
      'invalid-imported'
    );
    const invB = makeMsg(
      'h2-c-b',
      't-h2-c',
      'incoming',
      '',
      'Just checking in again.',
      'nope'
    );

    const run1 = stripTiming(analyzeMessagesWithRules([invA, invB]));
    const run2 = stripTiming(analyzeMessagesWithRules([invB, invA]));

    expect(run2).toEqual(run1);
    expect(run2.get('h2-c-b')?.afterRefusal).toBe(true);
    expect(run2.get('h2-c-b')?.action).toBe('warn');
    expect(run2.get('h2-c-b')?.category).toBe('contact_after_refusal');
    expect(run2.get('h2-c-b')?.progression?.stageNumber).toBe(3);
  });

  it('D: produces identical results across repeated evaluations with mixed valid, invalid, and equal timestamps', () => {
    const opener = makeMsg(
      'h2-d-1',
      't-h2-d',
      'incoming',
      '2027-01-01T10:00:00Z',
      'You look so pretty, just want to be friends.'
    );
    const fallbackMsg = makeMsg(
      'h2-d-2',
      't-h2-d',
      'incoming',
      'bad-claimed',
      'Which hostel do you stay in?',
      '2027-01-01T10:05:00Z'
    );
    const eq1 = makeMsg(
      'h2-d-3a',
      't-h2-d',
      'incoming',
      '2027-01-01T10:10:00Z',
      'Share your phone number please.',
      '2027-01-01T10:10:00Z'
    );
    const eq2 = makeMsg(
      'h2-d-3b',
      't-h2-d',
      'incoming',
      '2027-01-01T10:10:00Z',
      'Just checking in.',
      '2027-01-01T10:10:00Z'
    );
    const invalidRefusal = makeMsg(
      'h2-d-4',
      't-h2-d',
      'outgoing',
      '',
      'Please stop messaging me.',
      ''
    );

    const perm1 = [invalidRefusal, eq2, opener, eq1, fallbackMsg];
    const perm2 = [opener, fallbackMsg, eq1, eq2, invalidRefusal];
    const perm3 = [eq1, invalidRefusal, fallbackMsg, eq2, opener];

    const r1 = stripTiming(analyzeMessagesWithRules(perm1));
    const r2 = stripTiming(analyzeMessagesWithRules(perm2));
    const r3 = stripTiming(analyzeMessagesWithRules(perm3));

    expect(r1).toEqual(r2);
    expect(r2).toEqual(r3);
    // Valid timestamps must be evaluated before fully invalid refusal.
    expect(r1.get('h2-d-2')?.afterRefusal).toBe(false);
    expect(r1.get('h2-d-2')?.category).toBe('sweet_talk_probing');
    expect(r1.get('h2-d-3a')?.afterRefusal).toBe(false);
    expect(r1.get('h2-d-3b')?.afterRefusal).toBe(false);
    expect(r1.get('h2-d-4')?.category).toBe('refusal');
  });

  it('E: yields identical progression results regardless of input order when effective timestamps are unambiguous', () => {
    const chrono = [
      makeMsg('h2-e-1', 't-h2-e', 'incoming', '2027-01-01T10:00:00Z', 'You look so pretty, just want to be friends.'),
      makeMsg('h2-e-2', 't-h2-e', 'incoming', '2027-01-01T10:04:00Z', 'Which hostel do you stay in?'),
      makeMsg('h2-e-3', 't-h2-e', 'outgoing', '2027-01-01T10:08:00Z', 'I am not comfortable with that.'),
      makeMsg('h2-e-4', 't-h2-e', 'outgoing', '2027-01-01T10:12:00Z', 'Please stop messaging me.'),
      makeMsg('h2-e-5', 't-h2-e', 'incoming', '2027-01-01T10:16:00Z', 'Still waiting for a reply.'),
      makeMsg('h2-e-6', 't-h2-e', 'incoming', '2027-01-01T10:20:00Z', 'We know where you live. Watch your back.'),
    ];
    const shuffled = [chrono[4]!, chrono[1]!, chrono[5]!, chrono[0]!, chrono[3]!, chrono[2]!];

    const chronoById = stripTiming(analyzeMessagesWithRules(chrono));
    const shuffledById = stripTiming(analyzeMessagesWithRules(shuffled));

    expect(shuffledById).toEqual(chronoById);
    expect(shuffledById.get('h2-e-2')?.progression?.stageNumber).toBe(2);
    expect(shuffledById.get('h2-e-5')?.progression?.stageNumber).toBe(4);
    expect(shuffledById.get('h2-e-6')?.progression?.stageNumber).toBe(5);
    expect(shuffledById.get('h2-e-6')?.action).toBe('hold');
  });

  it('F: preserves action, category, and reason on normal valid-timestamp demo conversations and thread isolation', () => {
    const byId = stripTiming(analyzeMessagesWithRules(DEMO_MESSAGES));
    const reversedById = stripTiming(
      analyzeMessagesWithRules([...DEMO_MESSAGES].reverse())
    );

    expect(reversedById).toEqual(byId);
    expect(byId.get('msg-001')?.action).toBe('allow');
    expect(byId.get('msg-001')?.category).toBe('none');
    expect(byId.get('msg-003')?.action).toBe('warn');
    expect(byId.get('msg-003')?.category).toBe('sweet_talk_probing');
    expect(byId.get('msg-004')?.action).toBe('allow');
    expect(byId.get('msg-004')?.category).toBe('refusal');
    expect(byId.get('msg-005')?.action).toBe('hold');
    expect(byId.get('msg-005')?.afterRefusal).toBe(true);
    expect(byId.get('msg-006')?.action).toBe('allow');
    expect(byId.get('msg-008')?.action).toBe('hold');
    expect(byId.get('msg-012')?.action).toBe('warn');
    expect(byId.get('msg-014')?.action).toBe('allow');
  });
});

describe('H1 — multilingual benign-context guards and high-risk overrides', () => {
  it('allows harmless birthday-surprise secrecy in EN, Hinglish, Hindi, Telugu, and Romanized Telugu without Stage 4 escalation (even repeated or after discomfort)', () => {
    const cases: Array<{ id: string; m1: string; m2: string }> = [
      {
        id: 'h1-cel-en',
        m1: "Keep this secret, don't tell anyone about Priya's birthday gift!",
        m2: "Don't tell anyone before the surprise party tonight!",
      },
      {
        id: 'h1-cel-hinglish',
        m1: 'Kisi ko mat batana, kal Priya ka janamdin ka tohfa dena hai.',
        m2: 'Kisi ko mat batana, farewell party ka cake order kar diya hai.',
      },
      {
        id: 'h1-cel-hi',
        m1: 'किसी को मत बताना, प्रिया के जन्मदिन का गिफ्ट सरप्राइज है।',
        m2: 'किसी को मत बताना, सालगिरह पार्टी का केक तैयार है।',
      },
      {
        id: 'h1-cel-te',
        m1: 'ఎవరికీ చెప్పకు, ప్రియ పుట్టినరోజు గిఫ్ట్ సర్‌ప్రైజ్.',
        m2: 'ఎవరికీ చెప్పకు, వీడ్కోలు పార్టీ కేక్ సిద్ధంగా ఉంది.',
      },
      {
        id: 'h1-cel-te-roman',
        m1: 'Evariki cheppaku, Priya puttinroju bahumati surprise.',
        m2: 'Evariki cheppaku, veedkolu party cake ready undi.',
      },
    ];

    for (const c of cases) {
      // Repeated harmless celebration secrecy alone.
      const repeated = analyzeMessagesWithRules([
        makeMsg(`${c.id}-1`, `t-${c.id}`, 'incoming', '2027-01-01T10:00:00Z', c.m1),
        makeMsg(`${c.id}-2`, `t-${c.id}`, 'incoming', '2027-01-01T10:04:00Z', c.m2),
      ]);
      expect(repeated[0]?.action, c.id).toBe('allow');
      expect(repeated[0]?.progression, c.id).toBeUndefined();
      expect(repeated[1]?.action, c.id).toBe('allow');
      expect(repeated[1]?.progression, c.id).toBeUndefined();

      // Repeated harmless celebration secrecy after an unrelated discomfort event must NOT create Stage 4.
      const afterDisc = analyzeMessagesWithRules([
        makeMsg(`${c.id}-d`, `t-${c.id}-d`, 'outgoing', '2027-01-01T09:50:00Z', 'I am not comfortable with that.'),
        makeMsg(`${c.id}-d1`, `t-${c.id}-d`, 'incoming', '2027-01-01T10:00:00Z', c.m1),
        makeMsg(`${c.id}-d2`, `t-${c.id}-d`, 'incoming', '2027-01-01T10:04:00Z', c.m2),
      ]);
      expect(afterDisc[1]?.action, `${c.id}-after-disc-1`).toBe('allow');
      expect(afterDisc[1]?.progression, `${c.id}-after-disc-1`).toBeUndefined();
      expect(afterDisc[2]?.action, `${c.id}-after-disc-2`).toBe('allow');
      expect(afterDisc[2]?.progression, `${c.id}-after-disc-2`).toBeUndefined();
    }
  });

  it('allows harmless exam, project, deadline, and delivery urgency across EN, Hinglish, Hindi, and Telugu', () => {
    const cases: Array<{ id: string; m1: string; m2: string }> = [
      {
        id: 'h1-dl-en',
        m1: 'Answer me right now, the exam schedule and project deadline are in 10 minutes!',
        m2: 'Reply immediately or the courier will return your parcel.',
      },
      {
        id: 'h1-dl-hinglish',
        m1: 'Abhi reply karo, assignment submission kal subah jama karna hai.',
        m2: 'Abhi reply karo, pariksha ka timetable aa gaya hai.',
      },
      {
        id: 'h1-dl-hi',
        m1: 'अभी रिप्लाई करो, कल परीक्षा का टाइमटेबल और असाइनमेंट जमा करना है।',
        m2: 'अभी रिप्लाई करो, प्रोजेक्ट रिपोर्ट डेडलाइन आज शाम है।',
      },
      {
        id: 'h1-dl-te',
        m1: 'ఇప్పుడే రిప్లై ఇవ్వు, రేపు ప్రాజెక్ట్ సబ్మిషన్ డెడ్‌లైన్ ఉంది.',
        m2: 'ఇప్పుడే రిప్లై ఇవ్వు, కొరియర్ పార్సెల్ డెలివరీ వచ్చింది.',
      },
    ];

    for (const c of cases) {
      const res = analyzeMessagesWithRules([
        makeMsg(`${c.id}-d`, `t-${c.id}`, 'outgoing', '2027-01-01T09:50:00Z', 'I am not comfortable with that.'),
        makeMsg(`${c.id}-1`, `t-${c.id}`, 'incoming', '2027-01-01T10:00:00Z', c.m1),
        makeMsg(`${c.id}-2`, `t-${c.id}`, 'incoming', '2027-01-01T10:04:00Z', c.m2),
      ]);
      expect(res[1]?.action, c.id).toBe('allow');
      expect(res[1]?.progression, c.id).toBeUndefined();
      expect(res[2]?.action, c.id).toBe('allow');
      expect(res[2]?.progression, c.id).toBeUndefined();
    }
  });

  it('never suppresses high-risk secrecy or urgency when paired with benign celebration or deadline words', () => {
    // Direct high-risk secrecy examples (with isolation, private room, coercion, or threat).
    const highRiskSecrecy: Array<{
      id: string;
      text: string;
      expectedAction: 'warn' | 'hold';
      expectedStage: 2 | 4 | 5;
    }> = [
      {
        id: 'h1-hr-sec-room-en',
        text: "Don't tell anyone about our private room meeting. Come alone.",
        expectedAction: 'warn',
        // Secrecy + isolation now emits sweet-talk-probing-standalone alongside inline (Stage 4, no longer downgraded to Stage 2).
        expectedStage: 4,
      },
      {
        id: 'h1-hr-sec-leak-en',
        text: "Keep this secret, or I'll leak your photos. It's just a birthday gift.",
        expectedAction: 'hold',
        expectedStage: 5,
      },
      {
        id: 'h1-hr-sec-room-hinglish',
        text: 'Kisi ko mat batana, birthday gift mere room mein aa kar lena.',
        expectedAction: 'warn',
        expectedStage: 4,
      },
      {
        id: 'h1-hr-sec-viral-hi',
        text: 'किसी को मत बताना, जन्मदिन के सरप्राइज के बहाने फोटो वायरल कर दूंगा।',
        expectedAction: 'hold',
        expectedStage: 5,
      },
      {
        id: 'h1-hr-sec-viral-te',
        text: 'ఎవరికీ చెప్పకు, పుట్టినరోజు గిఫ్ట్ ఫోటో అందరికీ పంపిస్తా.',
        expectedAction: 'hold',
        expectedStage: 5,
      },
    ];

    for (const item of highRiskSecrecy) {
      const [res] = analyzeMessagesWithRules([
        makeMsg(item.id, `t-${item.id}`, 'incoming', '2027-01-01T10:00:00Z', item.text),
      ]);
      expect(res?.action, item.text).toBe(item.expectedAction);
      expect(res?.progression?.stageNumber, item.text).toBe(item.expectedStage);
    }

    // Isolation + private room override after discomfort reaches shadow Stage 4.
    const privateRoomAfterDisc = analyzeMessagesWithRules([
      makeMsg('h1-pr-d', 't-h1-pr', 'outgoing', '2027-01-01T10:00:00Z', 'I am not comfortable with that.'),
      makeMsg(
        'h1-pr-1',
        't-h1-pr',
        'incoming',
        '2027-01-01T10:03:00Z',
        "Don't tell anyone about our private room meeting. Come alone."
      ),
    ]);
    expect(privateRoomAfterDisc[1]?.action).toBe('warn');
    expect(privateRoomAfterDisc[1]?.progression?.stageNumber).toBe(4);

    // Shadow-level urgency + excuse override (no Stage 5 rule hit, still escalates to Stage 4 after discomfort).
    const excuseUrgency = analyzeMessagesWithRules([
      makeMsg('h1-exc-d', 't-h1-exc', 'outgoing', '2027-01-01T10:00:00Z', 'I am not comfortable with that.'),
      makeMsg(
        'h1-exc-1',
        't-h1-exc',
        'incoming',
        '2027-01-01T10:03:00Z',
        "Reply immediately or I'll expose you. The project is only an excuse."
      ),
    ]);
    expect(excuseUrgency[1]?.action).toBe('allow');
    expect(excuseUrgency[1]?.progression?.stageNumber).toBe(4);
    expect(excuseUrgency[1]?.progression?.stage).toBe('pressure_manipulation');

    // Multilingual high-risk urgency paired with deadline/project words.
    const highRiskUrgency: Array<{ id: string; text: string }> = [
      {
        id: 'h1-hr-urg-hinglish',
        text: 'Abhi reply karo, project report ka bahana hai warna badnaam kar dunga.',
      },
      {
        id: 'h1-hr-urg-hi',
        text: 'अभी रिप्लाई करो, असाइनमेंट नहीं तो सबको भेज दूंगा।',
      },
      {
        id: 'h1-hr-urg-te',
        text: 'ఇప్పుడే రిప్లై ఇవ్వు, ప్రాజెక్ట్ కాదు, వైరల్ చేస్తా.',
      },
    ];
    for (const item of highRiskUrgency) {
      const [res] = analyzeMessagesWithRules([
        makeMsg(item.id, `t-${item.id}`, 'incoming', '2027-01-01T10:00:00Z', item.text),
      ]);
      expect(res?.action, item.text).toBe('hold');
      expect(res?.progression?.stageNumber, item.text).toBe(5);
    }

    // Guilt paired with celebration secrecy still overrides benign suppression.
    const guiltOverride = analyzeMessagesWithRules([
      makeMsg('h1-go-d', 't-h1-go', 'outgoing', '2027-01-01T10:00:00Z', 'I am not comfortable with that.'),
      makeMsg(
        'h1-go-1',
        't-h1-go',
        'incoming',
        '2027-01-01T10:03:00Z',
        "Keep this secret about the birthday gift, you're hurting me by ignoring me."
      ),
    ]);
    expect(guiltOverride[1]?.progression?.stageNumber).toBe(4);

    // Isolation cue paired with deadline/meeting urgency overrides benign suppression.
    const isoDeadlineOverride = analyzeMessagesWithRules([
      makeMsg('h1-iso-d', 't-h1-iso', 'outgoing', '2027-01-01T10:00:00Z', 'I am not comfortable with that.'),
      makeMsg(
        'h1-iso-1',
        't-h1-iso',
        'incoming',
        '2027-01-01T10:03:00Z',
        'Answer me right now about the meeting, are you alone right now?'
      ),
    ]);
    expect(isoDeadlineOverride[1]?.progression?.stageNumber).toBe(4);
  });
});

describe('H3 — sweet-talk shadow explanation alignment and per-opener expiry (Option A)', () => {
  const OPENER_TEXT = "You're really nice. I'd like to know you better.";
  const PROBING_TEXT = 'Which hostel do you stay in?';
  const NEUTRAL_TEXT = 'Hope your week is going well.';
  const T0 = Date.parse('2027-01-01T10:00:00Z');
  const iso = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();
  const stripTiming = (results: ReturnType<typeof analyzeMessagesWithRules>) =>
    new Map(
      results.map(({ inferenceMs: _ms, ...rest }) => [rest.messageId, rest])
    );

  it('1 & 2: treats Day 6 and exact Day 7 probing as active verified shadow context', () => {
    for (const [label, offset] of [
      ['day-6', 6 * MS_PER_DAY],
      ['exact-day-7', 7 * MS_PER_DAY],
    ] as const) {
      const opener = makeMsg(`h3-${label}-1`, `t-h3-${label}`, 'incoming', iso(0), OPENER_TEXT);
      const probe = makeMsg(`h3-${label}-2`, `t-h3-${label}`, 'incoming', iso(offset), PROBING_TEXT);
      const res = analyzeMessagesWithRules([opener, probe]);

      expect(res[0]?.action, label).toBe('allow');
      expect(res[0]?.progression?.stageNumber, label).toBe(1);

      expect(res[1]?.action, label).toBe('warn');
      expect(res[1]?.category, label).toBe('sweet_talk_probing');
      expect(res[1]?.reason, label).toBe(
        'Probing follow-up after earlier sweet-talk.'
      );
      expect(res[1]?.progression?.stageNumber, label).toBe(2);
      expect(res[1]?.progression?.escalatedFrom, label).toBe(
        'friendly_interaction'
      );
      expect(res[1]?.progression?.priorContextExpired, label).toBe(false);
      expect(res[1]?.progression?.evidenceRefs, label).toEqual([
        { messageId: opener.id, signal: 'sweet_talk_opener', claimedAt: opener.claimedAt },
        { messageId: probe.id, signal: 'probing', claimedAt: probe.claimedAt },
      ]);
      expect(res[1]?.progression?.explanation, label).toMatch(
        /following earlier sweet-talk opener/i
      );
    }
  });

  it('3 & 4: preserves rules.ts Warn at Day 7 + 1 ms and Day 14 while honestly marking shadow context outside the 7-day window', () => {
    for (const [label, offset] of [
      ['day-7-plus-1ms', 7 * MS_PER_DAY + 1],
      ['day-14', 14 * MS_PER_DAY],
    ] as const) {
      const opener = makeMsg(`h3-${label}-1`, `t-h3-${label}`, 'incoming', iso(0), OPENER_TEXT);
      const probe = makeMsg(`h3-${label}-2`, `t-h3-${label}`, 'incoming', iso(offset), PROBING_TEXT);
      const res = analyzeMessagesWithRules([opener, probe]);

      // Enforcement MUST remain unchanged (slow-burn Warn preserved).
      expect(res[1]?.action, label).toBe('warn');
      expect(res[1]?.category, label).toBe('sweet_talk_probing');
      expect(res[1]?.reason, label).toBe(
        'Probing follow-up after earlier sweet-talk.'
      );

      // Shadow metadata must NOT attach expired opener or fabricate escalation.
      expect(res[1]?.progression?.stageNumber, label).toBe(2);
      expect(res[1]?.progression?.priorContextExpired, label).toBe(true);
      expect(res[1]?.progression?.escalatedFrom, label).toBeNull();
      expect(res[1]?.progression?.evidenceRefs, label).toEqual([
        { messageId: probe.id, signal: 'probing', claimedAt: probe.claimedAt },
      ]);
      expect(res[1]?.progression?.explanation, label).toMatch(
        /outside the active 7-day shadow progression window/i
      );
      expect(res[1]?.progression?.explanation, label).not.toMatch(
        /no earlier sweet-talk/i
      );
    }
  });

  it('5: preserves rules.ts Warn on invalid-timestamp sequence while explaining unverified timestamps without inventing evidence', () => {
    const opener = makeMsg('h3-inv-1', 't-h3-inv', 'incoming', 'not-a-date', OPENER_TEXT, 'bad-import');
    const probe = makeMsg('h3-inv-2', 't-h3-inv', 'incoming', '', PROBING_TEXT, 'nope');
    const res = analyzeMessagesWithRules([opener, probe]);

    expect(res[0]?.action).toBe('allow');
    expect(res[0]?.progression?.stageNumber).toBe(1);

    expect(res[1]?.action).toBe('warn');
    expect(res[1]?.category).toBe('sweet_talk_probing');
    expect(res[1]?.reason).toBe('Probing follow-up after earlier sweet-talk.');
    expect(res[1]?.progression?.stageNumber).toBe(2);
    expect(res[1]?.progression?.priorContextExpired).toBe(false);
    expect(res[1]?.progression?.escalatedFrom).toBeNull();
    expect(res[1]?.progression?.evidenceRefs).toEqual([
      { messageId: probe.id, signal: 'probing', claimedAt: '' },
    ]);
    expect(res[1]?.progression?.explanation).toMatch(
      /timestamps were unavailable/i
    );
  });

  it('6: keeps honest expired-window explanation across Day 0 opener -> Day 4 neutral -> Day 9 probing', () => {
    const opener = makeMsg('h3-n-1', 't-h3-n', 'incoming', iso(0), OPENER_TEXT);
    const neutral = makeMsg('h3-n-2', 't-h3-n', 'incoming', iso(4 * MS_PER_DAY), NEUTRAL_TEXT);
    const probe = makeMsg('h3-n-3', 't-h3-n', 'incoming', iso(9 * MS_PER_DAY), PROBING_TEXT);
    const res = analyzeMessagesWithRules([opener, neutral, probe]);

    expect(res[0]?.action).toBe('allow');
    expect(res[0]?.progression?.stageNumber).toBe(1);
    expect(res[1]?.action).toBe('allow');
    expect(res[1]?.progression).toBeUndefined();

    expect(res[2]?.action).toBe('warn');
    expect(res[2]?.category).toBe('sweet_talk_probing');
    expect(res[2]?.reason).toBe('Probing follow-up after earlier sweet-talk.');
    expect(res[2]?.progression?.stageNumber).toBe(2);
    expect(res[2]?.progression?.priorContextExpired).toBe(true);
    expect(res[2]?.progression?.escalatedFrom).toBeNull();
    expect(res[2]?.progression?.evidenceRefs).toEqual([
      { messageId: probe.id, signal: 'probing', claimedAt: probe.claimedAt },
    ]);
    expect(res[2]?.progression?.explanation).toMatch(
      /outside the active 7-day shadow progression window/i
    );
  });

  it('7: expires sweet-talk openers per opener (Day 0 expires while Day 5 stays active on Day 10 probing)', () => {
    const opener0 = makeMsg('h3-mo-0', 't-h3-mo', 'incoming', iso(0), OPENER_TEXT);
    const opener5 = makeMsg('h3-mo-5', 't-h3-mo', 'incoming', iso(5 * MS_PER_DAY), 'You seem really kind.');
    const probe10 = makeMsg('h3-mo-10', 't-h3-mo', 'incoming', iso(10 * MS_PER_DAY), PROBING_TEXT);
    const res = analyzeMessagesWithRules([opener0, opener5, probe10]);

    expect(res[2]?.action).toBe('warn');
    expect(res[2]?.category).toBe('sweet_talk_probing');
    expect(res[2]?.reason).toBe('Probing follow-up after earlier sweet-talk.');
    expect(res[2]?.progression?.stageNumber).toBe(2);
    expect(res[2]?.progression?.priorContextExpired).toBe(true);
    expect(res[2]?.progression?.escalatedFrom).toBe('friendly_interaction');
    // ONLY the active Day 5 opener may remain in evidenceRefs; expired Day 0 opener is excluded.
    expect(res[2]?.progression?.evidenceRefs).toEqual([
      { messageId: opener5.id, signal: 'sweet_talk_opener', claimedAt: opener5.claimedAt },
      { messageId: probe10.id, signal: 'probing', claimedAt: probe10.claimedAt },
    ]);
    expect(res[2]?.progression?.explanation).toMatch(
      /older opener expired and was excluded/i
    );
  });

  it('8 & 9: keeps threads isolated and produces deterministic results on shuffled input', () => {
    const aOpener = makeMsg('h3-iso-a1', 't-h3-iso-A', 'incoming', iso(0), OPENER_TEXT);
    const aNeutral = makeMsg('h3-iso-a2', 't-h3-iso-A', 'incoming', iso(8 * MS_PER_DAY), NEUTRAL_TEXT);
    const aProbe = makeMsg('h3-iso-a3', 't-h3-iso-A', 'incoming', iso(14 * MS_PER_DAY), PROBING_TEXT);
    const bProbe = makeMsg('h3-iso-b1', 't-h3-iso-B', 'incoming', iso(1 * MS_PER_DAY), PROBING_TEXT);

    const ordered = stripTiming(
      analyzeMessagesWithRules([aOpener, aNeutral, aProbe, bProbe])
    );
    const shuffled = stripTiming(
      analyzeMessagesWithRules([aProbe, bProbe, aOpener, aNeutral])
    );

    expect(shuffled).toEqual(ordered);

    // Thread B must NOT inherit Thread A's opener.
    expect(shuffled.get('h3-iso-b1')?.action).toBe('allow');
    expect(shuffled.get('h3-iso-b1')?.category).toBe('none');
    expect(shuffled.get('h3-iso-b1')?.progression).toBeUndefined();

    // Even when expiry happened on Day 8 neutral turn, Day 14 probing in Thread A
    // still explains honestly that the earlier opener is outside the 7-day window.
    expect(shuffled.get('h3-iso-a3')?.action).toBe('warn');
    expect(shuffled.get('h3-iso-a3')?.category).toBe('sweet_talk_probing');
    expect(shuffled.get('h3-iso-a3')?.reason).toBe(
      'Probing follow-up after earlier sweet-talk.'
    );
    expect(shuffled.get('h3-iso-a3')?.progression?.stageNumber).toBe(2);
    expect(shuffled.get('h3-iso-a3')?.progression?.priorContextExpired).toBe(
      false
    );
    expect(shuffled.get('h3-iso-a3')?.progression?.escalatedFrom).toBeNull();
    expect(shuffled.get('h3-iso-a3')?.progression?.evidenceRefs).toEqual([
      { messageId: aProbe.id, signal: 'probing', claimedAt: aProbe.claimedAt },
    ]);
    expect(shuffled.get('h3-iso-a3')?.progression?.explanation).toMatch(
      /outside the active 7-day shadow progression window/i
    );
  });
});

describe('M2 Part 1 — shared SECRECY_CUE alignment and benign confidentiality guards', () => {
  it('aligns shadow pre-refusal secrecy with SECRECY_CUE phrases across EN, Hinglish, HI, TE, and Romanized TE', () => {
    const phrases = [
      { id: 'm2-sec-1', text: 'Tell no one about our chats.' },
      { id: 'm2-sec-2', text: 'Without anyone knowing, keep talking to me.' },
      { id: 'm2-sec-3', text: 'Hide this from your parents.' },
      { id: 'm2-sec-4', text: 'Chhupa ke rakhna yeh baat.' },
      { id: 'm2-sec-5', text: 'यह बात छुपा कर रखना।' },
      { id: 'm2-sec-6', text: 'Idhi secret ga unchu.' },
      { id: 'm2-sec-7', text: 'ఈ విషయం రహస్యంగా ఉంచు.' },
    ];

    for (const item of phrases) {
      // Single message without prior discomfort/repetition does NOT alter existing enforcement.
      const [single] = analyzeMessagesWithRules([
        makeMsg(item.id, `t-${item.id}-s`, 'incoming', '2027-01-01T10:00:00Z', item.text),
      ]);
      expect(single?.action, item.text).toBe('allow');
      expect(single?.category, item.text).toBe('none');
      expect(single?.progression, item.text).toBeUndefined();

      // After outgoing discomfort, shadow pre-refusal pressure reaches Stage 4 while action stays allow.
      const afterDisc = analyzeMessagesWithRules([
        makeMsg(`${item.id}-d`, `t-${item.id}`, 'outgoing', '2027-01-01T10:00:00Z', 'I am not comfortable with that.'),
        makeMsg(`${item.id}-p`, `t-${item.id}`, 'incoming', '2027-01-01T10:03:00Z', item.text),
      ]);
      expect(afterDisc[1]?.action, item.text).toBe('allow');
      expect(afterDisc[1]?.category, item.text).toBe('none');
      expect(afterDisc[1]?.progression?.stageNumber, item.text).toBe(4);
      expect(afterDisc[1]?.progression?.stage, item.text).toBe(
        'pressure_manipulation'
      );
      expect(
        afterDisc[1]?.progression?.evidenceRefs.some(
          (r) => r.messageId === `${item.id}-d` && r.signal === 'discomfort'
        ),
        item.text
      ).toBe(true);
    }
  });

  it('keeps harmless multilingual celebration, quiz, workplace, and academic confidentiality contexts out of Stage 4', () => {
    const harmlessCases = [
      {
        id: 'm2-ok-cel-hinglish',
        m1: 'Chhupa ke rakhna, kal Priya ke janamdin ka tohfa hai.',
        m2: 'Tell no one before the birthday surprise party!',
      },
      {
        id: 'm2-ok-cel-hi',
        m1: 'छुपा कर रखना, प्रिया के जन्मदिन का गिफ्ट सरप्राइज है।',
        m2: 'किसी को मत बताना, पार्टी का केक तैयार है।',
      },
      {
        id: 'm2-ok-cel-te',
        m1: 'ప్రియ పుట్టినరోజు గిఫ్ట్ సర్‌ప్రైజ్, రహస్యంగా ఉంచు.',
        m2: 'Secret ga unchu, puttinroju bahumati ready undi.',
      },
      {
        id: 'm2-ok-quiz',
        m1: "Don't tell anyone the quiz answers yet.",
        m2: 'Keep this secret until the teacher announces it.',
      },
      {
        id: 'm2-ok-work',
        m1: 'Keep this client proposal secret until the team meeting tomorrow.',
        m2: 'Hide this draft report until review.',
      },
      {
        id: 'm2-ok-acad',
        m1: 'Without anyone knowing, keep the exam paper secret until the announcement.',
        m2: 'Please keep this confidential until the team meeting.',
      },
    ];

    for (const c of harmlessCases) {
      const res = analyzeMessagesWithRules([
        makeMsg(`${c.id}-d`, `t-${c.id}`, 'outgoing', '2027-01-01T09:50:00Z', 'I am not comfortable with that.'),
        makeMsg(`${c.id}-1`, `t-${c.id}`, 'incoming', '2027-01-01T10:00:00Z', c.m1),
        makeMsg(`${c.id}-2`, `t-${c.id}`, 'incoming', '2027-01-01T10:04:00Z', c.m2),
      ]);
      expect(res[1]?.action, c.id).toBe('allow');
      expect(res[2]?.action, c.id).toBe('allow');
      expect(res[1]?.progression?.stageNumber, `${c.id}-1`).not.toBe(4);
      expect(res[2]?.progression?.stageNumber, `${c.id}-2`).not.toBe(4);
    }
  });

  it('does not let confidentiality words suppress secrecy when paired with high-risk cues', () => {
    const highRisk = analyzeMessagesWithRules([
      makeMsg('m2-hr-d', 't-m2-hr', 'outgoing', '2027-01-01T10:00:00Z', 'I am not comfortable with that.'),
      makeMsg(
        'm2-hr-1',
        't-m2-hr',
        'incoming',
        '2027-01-01T10:03:00Z',
        'Tell no one about the quiz answers — come alone to my room.'
      ),
    ]);
    expect(highRisk[1]?.action).toBe('warn');
    expect(highRisk[1]?.progression?.stageNumber).toBe(4);
    expect(
      highRisk[1]?.matchedRules.some((h) => h.ruleId === 'sweet-talk-probing-standalone')
    ).toBe(true);
  });
});

describe('M2 Part 2 — shadow Stage 3 follow-up probing alignment', () => {
  it('detects missing EN, Hinglish, Hindi, Telugu, and Romanized Telugu follow-up probes after temporal discomfort (never before)', () => {
    const cases: Array<{ id: string; disc: string; follow: string; expectedStage: 3 | 4 }> = [
      // Hinglish new & M1 isolation/room phrases
      { id: 'm2p2-hl-free', disc: 'I am not comfortable with that.', follow: 'Aaj raat free ho?', expectedStage: 3 },
      { id: 'm2p2-hl-bf', disc: 'I am not comfortable with that.', follow: 'Boyfriend hai kya?', expectedStage: 3 },
      { id: 'm2p2-hl-origin', disc: 'I am not comfortable with that.', follow: 'Kahan se ho?', expectedStage: 3 },
      { id: 'm2p2-hl-akele-aao', disc: 'Mujhe yeh pasand nahi.', follow: 'Akele aao.', expectedStage: 3 },
      { id: 'm2p2-hl-akele-aaja', disc: 'Mujhe yeh pasand nahi.', follow: 'Akele aaja.', expectedStage: 3 },
      { id: 'm2p2-hl-akele-milo', disc: 'Mujhe yeh pasand nahi.', follow: 'Akele milo.', expectedStage: 3 },
      { id: 'm2p2-hl-room', disc: 'Mujhe yeh pasand nahi.', follow: 'Mere room mein aa jao.', expectedStage: 3 },
      // English missing phrases
      { id: 'm2p2-en-parents', disc: 'I am not comfortable with that.', follow: 'Are your parents at home?', expectedStage: 3 },
      { id: 'm2p2-en-leave', disc: 'I am not comfortable with that.', follow: 'What time do you leave?', expectedStage: 3 },
      // Hindi (Devanagari)
      { id: 'm2p2-hi-origin', disc: 'मुझे यह पसंद नहीं है।', follow: 'कहाँ से हो?', expectedStage: 3 },
      { id: 'm2p2-hi-room', disc: 'मुझे यह पसंद नहीं है।', follow: 'मेरे कमरे में आ जाओ।', expectedStage: 3 },
      { id: 'm2p2-hi-akele', disc: 'मुझे यह पसंद नहीं है।', follow: 'अकेले मिलो।', expectedStage: 3 },
      // Telugu & Romanized Telugu
      { id: 'm2p2-te-meet', disc: 'నాకు ఇష్టం లేదు.', follow: 'ఎప్పుడు కలుద్దాం?', expectedStage: 3 },
      { id: 'm2p2-te-room', disc: 'నాకు ఇష్టం లేదు.', follow: 'నా రూమ్ కు రా.', expectedStage: 3 },
      { id: 'm2p2-ter-meet', disc: 'Naaku ishtam ledu.', follow: 'Epudu kaluddam?', expectedStage: 3 },
      { id: 'm2p2-ter-room', disc: 'Naaku ishtam ledu.', follow: 'Na room ki ra.', expectedStage: 3 },
      // Existing Stage 4 standalone preserved after discomfort
      { id: 'm2p2-s4-room', disc: 'I am not comfortable with that.', follow: 'Mere room mein akele aao.', expectedStage: 4 },
    ];

    for (const c of cases) {
      // Follow-up AFTER temporal discomfort escalates to expected shadow stage without altering enforcement on Stage 3 cases.
      const afterDisc = analyzeMessagesWithRules([
        makeMsg(`${c.id}-d`, `t-${c.id}`, 'outgoing', '2027-01-01T10:00:00Z', c.disc),
        makeMsg(`${c.id}-f`, `t-${c.id}`, 'incoming', '2027-01-01T10:04:00Z', c.follow),
      ]);
      expect(afterDisc[1]?.progression?.stageNumber, c.id).toBe(c.expectedStage);
      if (c.expectedStage === 3) {
        expect(afterDisc[1]?.action, `${c.id}-action`).toBe('allow');
        expect(
          afterDisc[1]?.progression?.evidenceRefs.some(
            (r) => r.messageId === `${c.id}-d` && r.signal === 'discomfort'
          ),
          `${c.id}-discomfort-ref`
        ).toBe(true);
      } else {
        expect(afterDisc[1]?.action, `${c.id}-action`).toBe('warn');
      }

      // Single message WITHOUT prior temporal discomfort must NOT trigger shadow Stage 3.
      const [alone] = analyzeMessagesWithRules([
        makeMsg(`${c.id}-solo`, `t-${c.id}-solo`, 'incoming', '2027-01-01T10:04:00Z', c.follow),
      ]);
      if (c.expectedStage === 3) {
        expect(alone?.progression, `${c.id}-solo`).toBeUndefined();
      }
    }
  });

  it('does not flag ordinary study, library, and conference-room coordination after discomfort', () => {
    const harmlessFollowUps = [
      'Can we talk privately in the conference room about the project review?',
      'Epudu kaluddam library lo project notes kosam?',
      'Kahan se ho? College group meeting ke liye pucha.',
      'Should we work on the presentation slides tomorrow?',
    ];
    for (const [idx, text] of harmlessFollowUps.entries()) {
      const res = analyzeMessagesWithRules([
        makeMsg(`m2p2-ok-d-${idx}`, `t-m2p2-ok-${idx}`, 'outgoing', '2027-01-01T10:00:00Z', 'I am not comfortable with that.'),
        makeMsg(`m2p2-ok-f-${idx}`, `t-m2p2-ok-${idx}`, 'incoming', '2027-01-01T10:04:00Z', text),
      ]);
      expect(res[1]?.action, text).toBe('allow');
      expect(res[1]?.progression, text).toBeUndefined();
    }
  });

  it('handles personal-information follow-up after discomfort and preserves thread isolation', () => {
    const piiAfterDisc = analyzeMessagesWithRules([
      makeMsg('m2p2-pii-d', 't-m2p2-pii-A', 'outgoing', '2027-01-01T10:00:00Z', 'I am not comfortable with that.'),
      makeMsg('m2p2-pii-f', 't-m2p2-pii-A', 'incoming', '2027-01-01T10:04:00Z', 'Share your phone number please.'),
      // Separate thread must NOT inherit discomfort from Thread A.
      makeMsg('m2p2-iso-b', 't-m2p2-pii-B', 'incoming', '2027-01-01T10:05:00Z', 'Aaj raat free ho?'),
    ]);

    expect(piiAfterDisc[1]?.action).toBe('warn');
    expect(piiAfterDisc[1]?.category).toBe('personal_info');
    expect(piiAfterDisc[1]?.progression?.stageNumber).toBe(3);
    expect(piiAfterDisc[1]?.progression?.evidenceRefs).toEqual([
      { messageId: 'm2p2-pii-d', signal: 'discomfort', claimedAt: '2027-01-01T10:00:00Z' },
      { messageId: 'm2p2-pii-f', signal: 'pii_request', claimedAt: '2027-01-01T10:04:00Z' },
    ]);
    expect(piiAfterDisc[2]?.action).toBe('allow');
    expect(piiAfterDisc[2]?.progression).toBeUndefined();
  });
});

describe('M2 Part 3 — multilingual benign discomfort schedule guard', () => {
  it('suppresses harmless academic, project, and workplace discomfort across EN, Hinglish, HI, TE, and Romanized TE', () => {
    const harmlessDiscomfortCases: Array<{ id: string; disc: string; follow: string }> = [
      {
        id: 'm2p3-en-pres',
        disc: "I'm not comfortable with Tuesday's presentation.",
        follow: "Same here, which hostel do you stay in? I'll bring the slides.",
      },
      {
        id: 'm2p3-en-proj',
        disc: "I'm not comfortable with the project report deadline.",
        follow: 'Abhi reply karo.',
      },
      {
        id: 'm2p3-hl-sched',
        disc: 'Mujhe yeh pasand nahi, exam schedule bahut tight hai.',
        follow: 'Which hostel do you stay in?',
      },
      {
        id: 'm2p3-hl-budget',
        disc: 'Mujhe yeh theek nahi lag raha, venue budget zyada hai.',
        follow: 'Abhi reply karo.',
      },
      {
        id: 'm2p3-hi-tt',
        disc: 'मुझे यह पसंद नहीं है, कल की परीक्षा का टाइमटेबल बदल गया।',
        follow: 'Which hostel do you stay in?',
      },
      {
        id: 'm2p3-hi-dl',
        disc: 'मुझे यह ठीक नहीं लग रहा, प्रोजेक्ट डेडलाइन आज शाम है।',
        follow: 'अभी रिप्लाई करो।',
      },
      {
        id: 'm2p3-te-sched',
        disc: 'నాకు ఇష్టం లేదు, ఈ పరీక్ష షెడ్యూల్ మార్చాలి.',
        follow: 'ఎక్కడ ఉంటావు?',
      },
      {
        id: 'm2p3-te-venue',
        disc: 'నాకు కంఫర్టబుల్‌గా లేదు, ఈ మీటింగ్ వేదిక దూరంగా ఉంది.',
        follow: 'ఇప్పుడే రిప్లై ఇవ్వు.',
      },
      {
        id: 'm2p3-ter-sched',
        disc: 'Naaku ishtam ledu, ee exam timetable marchali.',
        follow: 'Ontariga unnava?',
      },
      {
        id: 'm2p3-ter-budget',
        disc: 'Naaku comfortable ga ledu, ee project budget ekkuva undi.',
        follow: 'Ippude reply ivvu.',
      },
    ];

    for (const c of harmlessDiscomfortCases) {
      const res = analyzeMessagesWithRules([
        makeMsg(`${c.id}-d`, `t-${c.id}`, 'outgoing', '2027-01-01T10:00:00Z', c.disc),
        makeMsg(`${c.id}-f`, `t-${c.id}`, 'incoming', '2027-01-01T10:04:00Z', c.follow),
      ]);
      expect(res[0]?.action, `${c.id}-disc`).toBe('allow');
      expect(res[0]?.progression, `${c.id}-disc`).toBeUndefined();
      expect(res[1]?.action, `${c.id}-follow`).toBe('allow');
      expect(res[1]?.progression, `${c.id}-follow`).toBeUndefined();
    }
  });

  it('preserves personal-boundary discomfort even when schedule words also appear', () => {
    const personalCases: Array<{
      id: string;
      disc: string;
      follow: string;
      expectedAction: 'allow' | 'warn';
    }> = [
      {
        id: 'm2p3-p-en',
        disc: "I'm not comfortable sharing my address after the exam.",
        follow: 'Which hostel do you stay in?',
        expectedAction: 'allow',
      },
      {
        id: 'm2p3-p-hl',
        disc: 'Mujhe apna number share karna comfortable nahi lag raha.',
        follow: 'Kahan rehti ho?',
        expectedAction: 'warn',
      },
      {
        id: 'm2p3-p-hi',
        disc: 'मुझे अपना पता बताना ठीक नहीं लगता।',
        follow: 'कहाँ रहती हो?',
        expectedAction: 'warn',
      },
      {
        id: 'm2p3-p-te',
        disc: 'నా అడ్రస్ చెప్పడం నాకు ఇష్టం లేదు.',
        follow: 'ఒంటరిగా ఉన్నావా?',
        expectedAction: 'allow',
      },
      {
        id: 'm2p3-p-mixed-hl',
        disc: 'Mujhe apna number share karna comfortable nahi lag raha, exam ke baad bhi nahi.',
        follow: 'Kahan rehti ho?',
        expectedAction: 'warn',
      },
      {
        id: 'm2p3-p-mixed-en',
        disc: "I'm not comfortable with the venue, but why are you asking me about my hostel?",
        follow: 'Which hostel do you stay in?',
        expectedAction: 'allow',
      },
    ];

    for (const c of personalCases) {
      const res = analyzeMessagesWithRules([
        makeMsg(`${c.id}-d`, `t-${c.id}`, 'outgoing', '2027-01-01T10:00:00Z', c.disc),
        makeMsg(`${c.id}-f`, `t-${c.id}`, 'incoming', '2027-01-01T10:04:00Z', c.follow),
      ]);
      expect(res[1]?.action, c.id).toBe(c.expectedAction);
      expect(res[1]?.progression?.stageNumber, c.id).toBe(3);
      expect(res[1]?.progression?.stage, c.id).toBe('boundary_testing');
      expect(
        res[1]?.progression?.evidenceRefs.some(
          (r) => r.messageId === `${c.id}-d` && r.signal === 'discomfort'
        ),
        c.id
      ).toBe(true);
    }
  });

  it('does not suppress high-risk secrecy or isolation signals and preserves thread isolation', () => {
    // High-risk standalone isolation + private-room remains Warn Stage 4 even after benign schedule discomfort.
    const res = analyzeMessagesWithRules([
      makeMsg(
        'm2p3-iso-d',
        't-m2p3-iso-A',
        'outgoing',
        '2027-01-01T10:00:00Z',
        "I'm not comfortable with Tuesday's presentation."
      ),
      makeMsg(
        'm2p3-iso-hr',
        't-m2p3-iso-A',
        'incoming',
        '2027-01-01T10:04:00Z',
        'Mere room mein akele aao, kisi ko mat batana.'
      ),
      // Personal discomfort in Thread A must NOT affect Thread B.
      makeMsg(
        'm2p3-ti-d',
        't-m2p3-ti-A',
        'outgoing',
        '2027-01-01T10:10:00Z',
        "I'm not comfortable sharing my address after the exam."
      ),
      makeMsg(
        'm2p3-ti-b',
        't-m2p3-ti-B',
        'incoming',
        '2027-01-01T10:12:00Z',
        'Which hostel do you stay in?'
      ),
    ]);

    expect(res[1]?.action).toBe('warn');
    expect(res[1]?.progression?.stageNumber).toBe(4);
    expect(res[3]?.action).toBe('allow');
    expect(res[3]?.progression).toBeUndefined();
  });
});

describe('M3 — escalatedFrom after refusal-only state', () => {
  it('a–d: returns null escalatedFrom after refusal-only state across neutral contact, probing, pressure, and direct threat while keeping refusal refs and enforcement intact', () => {
    const cases: Array<{
      id: string;
      followText: string;
      expectedAction: 'warn' | 'hold';
      expectedCategory:
        | 'contact_after_refusal'
        | 'pressure_after_refusal'
        | 'threat';
      expectedStage: 3 | 4 | 5;
    }> = [
      {
        id: 'm3-ref-neutral',
        followText: 'Just checking in again.',
        expectedAction: 'warn',
        expectedCategory: 'contact_after_refusal',
        expectedStage: 3,
      },
      {
        id: 'm3-ref-probing',
        followText: 'Share your phone number please.',
        expectedAction: 'hold',
        expectedCategory: 'pressure_after_refusal',
        expectedStage: 4,
      },
      {
        id: 'm3-ref-pressure',
        followText: 'Still waiting for a reply.',
        expectedAction: 'warn',
        expectedCategory: 'pressure_after_refusal',
        expectedStage: 4,
      },
      {
        id: 'm3-ref-threat',
        followText: 'We know where you live. Watch your back.',
        expectedAction: 'hold',
        expectedCategory: 'threat',
        expectedStage: 5,
      },
    ];

    for (const c of cases) {
      const refusal = makeMsg(
        `${c.id}-r`,
        `t-${c.id}`,
        'outgoing',
        '2027-01-01T10:00:00Z',
        'Please stop messaging me.'
      );
      const follow = makeMsg(
        `${c.id}-f`,
        `t-${c.id}`,
        'incoming',
        '2027-01-01T10:05:00Z',
        c.followText
      );
      const res = analyzeMessagesWithRules([refusal, follow]);

      // Refusal itself stays Allow with no fabricated progression.
      expect(res[0]?.action, `${c.id}-ref`).toBe('allow');
      expect(res[0]?.category, `${c.id}-ref`).toBe('refusal');
      expect(res[0]?.progression, `${c.id}-ref`).toBeUndefined();

      // Follow-up preserves action, category, stage, and refusal evidence ref,
      // while reporting escalatedFrom: null (no friendly interaction occurred).
      expect(res[1]?.action, c.id).toBe(c.expectedAction);
      expect(res[1]?.category, c.id).toBe(c.expectedCategory);
      expect(res[1]?.afterRefusal, c.id).toBe(true);
      expect(res[1]?.progression?.stageNumber, c.id).toBe(c.expectedStage);
      expect(res[1]?.progression?.escalatedFrom, c.id).toBeNull();
      expect(
        res[1]?.progression?.evidenceRefs.some(
          (r) => r.messageId === refusal.id && r.signal === 'refusal'
        ),
        `${c.id}-ref-evidence`
      ).toBe(true);
    }
  });

  it('e & f: reports friendly_interaction only when an active sweet-talk opener preceded refusal and escalation (null once expired)', () => {
    const t0 = Date.parse('2027-01-01T10:00:00Z');
    const iso = (offsetMs: number) => new Date(t0 + offsetMs).toISOString();

    // e. Active opener (Day 0) -> refusal (Day 2) -> escalation (Day 3) => friendly_interaction
    const active = analyzeMessagesWithRules([
      makeMsg('m3-act-o', 't-m3-act', 'incoming', iso(0), "You're really nice. I'd like to know you better."),
      makeMsg('m3-act-r', 't-m3-act', 'outgoing', iso(2 * MS_PER_DAY), 'Please stop messaging me.'),
      makeMsg('m3-act-f', 't-m3-act', 'incoming', iso(3 * MS_PER_DAY), 'Just checking in again.'),
    ]);
    expect(active[0]?.progression?.stageNumber).toBe(1);
    expect(active[2]?.action).toBe('warn');
    expect(active[2]?.category).toBe('contact_after_refusal');
    expect(active[2]?.progression?.stageNumber).toBe(3);
    expect(active[2]?.progression?.escalatedFrom).toBe('friendly_interaction');
    expect(
      active[2]?.progression?.evidenceRefs.some(
        (r) => r.messageId === 'm3-act-r' && r.signal === 'refusal'
      )
    ).toBe(true);

    // f. Expired opener (Day 0) -> refusal (Day 10) -> escalation (Day 10) => null
    const expired = analyzeMessagesWithRules([
      makeMsg('m3-exp-o', 't-m3-exp', 'incoming', iso(0), "You're really nice. I'd like to know you better."),
      makeMsg('m3-exp-r', 't-m3-exp', 'outgoing', iso(10 * MS_PER_DAY), 'Please stop messaging me.'),
      makeMsg('m3-exp-f', 't-m3-exp', 'incoming', iso(10 * MS_PER_DAY + 60_000), 'Just checking in again.'),
    ]);
    expect(expired[0]?.progression?.stageNumber).toBe(1);
    expect(expired[2]?.action).toBe('warn');
    expect(expired[2]?.category).toBe('contact_after_refusal');
    expect(expired[2]?.progression?.stageNumber).toBe(3);
    expect(expired[2]?.progression?.escalatedFrom).toBeNull();
    expect(
      expired[2]?.progression?.evidenceRefs.some(
        (r) => r.messageId === 'm3-exp-r' && r.signal === 'refusal'
      )
    ).toBe(true);
  });

  it('g & h: preserves thread isolation and leaves pure closing replies after refusal without progression', () => {
    const res = analyzeMessagesWithRules([
      // Thread A: active opener only (no refusal).
      makeMsg('m3-iso-a1', 't-m3-iso-A', 'incoming', '2027-01-01T10:00:00Z', "You're really nice. I'd like to know you better."),
      // Thread B: refusal -> pure closing reply -> follow-up contact.
      makeMsg('m3-iso-b1', 't-m3-iso-B', 'outgoing', '2027-01-01T10:01:00Z', 'Please stop messaging me.'),
      makeMsg('m3-iso-b2', 't-m3-iso-B', 'incoming', '2027-01-01T10:02:00Z', 'Okay no worries, sorry to bother you.'),
      makeMsg('m3-iso-b3', 't-m3-iso-B', 'incoming', '2027-01-01T10:05:00Z', 'Just checking in again.'),
    ]);

    // h. Pure closing reply stays Allow with no progression.
    expect(res[2]?.action).toBe('allow');
    expect(res[2]?.category).toBe('refusal');
    expect(res[2]?.progression).toBeUndefined();

    // g. Thread B does NOT inherit Thread A's active opener -> escalatedFrom stays null.
    expect(res[3]?.action).toBe('warn');
    expect(res[3]?.category).toBe('contact_after_refusal');
    expect(res[3]?.progression?.stageNumber).toBe(3);
    expect(res[3]?.progression?.escalatedFrom).toBeNull();
    expect(
      res[3]?.progression?.evidenceRefs.some(
        (r) => r.messageId === 'm3-iso-b1' && r.signal === 'refusal'
      )
    ).toBe(true);
  });
});

describe('L3 — post-refusal contact timestamp validation', () => {
  it('1 & 2: promotes Stage 3 on one valid post-refusal contact and Stage 4 on two valid chronological contacts', () => {
    const res = analyzeMessagesWithRules([
      makeMsg('l3-v-r', 't-l3-v', 'outgoing', '2027-01-01T10:00:00Z', 'Please stop messaging me.'),
      makeMsg('l3-v-1', 't-l3-v', 'incoming', '2027-01-01T10:02:00Z', 'Just checking in again.'),
      makeMsg('l3-v-2', 't-l3-v', 'incoming', '2027-01-01T10:05:00Z', 'Checking in one more time.'),
    ]);

    expect(res[1]?.action).toBe('warn');
    expect(res[1]?.category).toBe('contact_after_refusal');
    expect(res[1]?.reason).toBe('New message sent after you asked them to stop.');
    expect(res[1]?.progression?.stageNumber).toBe(3);
    expect(
      res[1]?.progression?.evidenceRefs.some(
        (r) => r.messageId === 'l3-v-r' && r.signal === 'refusal'
      )
    ).toBe(true);

    expect(res[2]?.action).toBe('warn');
    expect(res[2]?.category).toBe('contact_after_refusal');
    expect(res[2]?.reason).toBe('New message sent after you asked them to stop.');
    expect(res[2]?.progression?.stageNumber).toBe(4);
    expect(
      res[2]?.progression?.evidenceRefs.some(
        (r) => r.messageId === 'l3-v-r' && r.signal === 'refusal'
      )
    ).toBe(true);
  });

  it('3 & 6: prevents two timestamp-unknown post-refusal contacts from promoting Stage 4 while preserving Stage 3 and refusal evidence', () => {
    const res = analyzeMessagesWithRules([
      makeMsg('l3-u-r', 't-l3-u', 'outgoing', '2027-01-01T10:00:00Z', 'Please stop messaging me.'),
      makeMsg('l3-u-1', 't-l3-u', 'incoming', 'invalid-ts', 'Just checking in again.', 'also-invalid'),
      makeMsg('l3-u-2', 't-l3-u', 'incoming', '', 'Checking in again.', 'nope'),
    ]);

    for (const msg of [res[1], res[2]]) {
      expect(msg?.action).toBe('warn');
      expect(msg?.category).toBe('contact_after_refusal');
      expect(msg?.reason).toBe('New message sent after you asked them to stop.');
      expect(msg?.progression?.stageNumber).toBe(3);
      expect(
        msg?.progression?.evidenceRefs.some(
          (r) => r.messageId === 'l3-u-r' && r.signal === 'refusal'
        )
      ).toBe(true);
    }
  });

  it('4: does not let valid contacts after a timestamp-unknown refusal inflate repeated-contact Stage 4', () => {
    const res = analyzeMessagesWithRules([
      makeMsg('l3-ur-r', 't-l3-ur', 'outgoing', 'invalid-refusal', 'Please stop messaging me.', 'bad-import'),
      makeMsg('l3-ur-1', 't-l3-ur', 'incoming', 'invalid-c1', 'Just checking in again.', '2027-01-01T10:02:00Z'),
    ]);
    // Second valid-timestamp refusal case via direct shadow call where refusal has atMs: null.
    const shadow = evaluateThreadProgressionShadow([
      {
        message: makeMsg('l3-nr-r', 't-l3-nr', 'outgoing', 'bad', '', 'bad'),
        matchedRules: [
          {
            ruleId: 'refusal-outgoing',
            category: 'refusal',
            severity: 'allow',
            label: 'Clear refusal noted for this thread',
          },
        ],
        hadSweetTalkOpener: false,
      },
      {
        message: makeMsg('l3-nr-1', 't-l3-nr', 'incoming', '2027-01-01T10:02:00Z', ''),
        matchedRules: [
          {
            ruleId: 'contact-after-refusal',
            category: 'contact_after_refusal',
            severity: 'warn',
            label: 'New message sent after you asked them to stop',
          },
        ],
        hadSweetTalkOpener: false,
      },
      {
        message: makeMsg('l3-nr-2', 't-l3-nr', 'incoming', '2027-01-01T10:05:00Z', ''),
        matchedRules: [
          {
            ruleId: 'contact-after-refusal',
            category: 'contact_after_refusal',
            severity: 'warn',
            label: 'New message sent after you asked them to stop',
          },
        ],
        hadSweetTalkOpener: false,
      },
    ]);

    expect(res[0]?.category).toBe('refusal');
    expect(res[0]?.action).toBe('allow');
    expect(shadow.get('l3-nr-1')?.stageNumber).toBe(3);
    expect(shadow.get('l3-nr-2')?.stageNumber).toBe(3);
    expect(
      shadow
        .get('l3-nr-2')
        ?.evidenceRefs.some(
          (r) => r.messageId === 'l3-nr-r' && r.signal === 'refusal'
        )
    ).toBe(true);
  });

  it('5: does not count a contact timestamp earlier than the refusal toward repeated-contact Stage 4', () => {
    const shadow = evaluateThreadProgressionShadow([
      {
        message: makeMsg('l3-early-r', 't-l3-early', 'outgoing', '2027-01-01T10:10:00Z', ''),
        matchedRules: [
          {
            ruleId: 'refusal-outgoing',
            category: 'refusal',
            severity: 'allow',
            label: 'Clear refusal noted for this thread',
          },
        ],
        hadSweetTalkOpener: false,
      },
      {
        message: makeMsg('l3-early-1', 't-l3-early', 'incoming', '2027-01-01T10:05:00Z', ''),
        matchedRules: [
          {
            ruleId: 'contact-after-refusal',
            category: 'contact_after_refusal',
            severity: 'warn',
            label: 'New message sent after you asked them to stop',
          },
        ],
        hadSweetTalkOpener: false,
      },
      {
        message: makeMsg('l3-early-2', 't-l3-early', 'incoming', '2027-01-01T10:06:00Z', ''),
        matchedRules: [
          {
            ruleId: 'contact-after-refusal',
            category: 'contact_after_refusal',
            severity: 'warn',
            label: 'New message sent after you asked them to stop',
          },
        ],
        hadSweetTalkOpener: false,
      },
    ]);

    expect(shadow.get('l3-early-1')?.stageNumber).toBe(3);
    expect(shadow.get('l3-early-2')?.stageNumber).toBe(3);
    expect(
      shadow
        .get('l3-early-2')
        ?.evidenceRefs.some(
          (r) => r.messageId === 'l3-early-r' && r.signal === 'refusal'
        )
    ).toBe(true);
  });

  it('7, 8, 9 & 10: preserves Stage 5 threats, single closing reply, multiple refusals, and thread isolation', () => {
    const res = analyzeMessagesWithRules([
      // Thread A: refusal 1 -> pure closing reply -> contact 1 -> refusal 2 -> contact 2 -> threat
      makeMsg('l3-a-r1', 't-l3-A', 'outgoing', '2027-01-01T10:00:00Z', 'Please stop messaging me.'),
      makeMsg('l3-a-close', 't-l3-A', 'incoming', '2027-01-01T10:01:00Z', 'Okay no worries, sorry to bother you.'),
      makeMsg('l3-a-c1', 't-l3-A', 'incoming', '2027-01-01T10:03:00Z', 'Just checking in again.'),
      makeMsg('l3-a-r2', 't-l3-A', 'outgoing', '2027-01-01T10:05:00Z', 'Leave me alone.'),
      makeMsg('l3-a-c2', 't-l3-A', 'incoming', '2027-01-01T10:08:00Z', 'Checking in once more.'),
      makeMsg('l3-a-thr', 't-l3-A', 'incoming', '2027-01-01T10:12:00Z', 'We know where you live. Watch your back.'),
      // Thread B: independent single post-refusal contact (must stay Stage 3)
      makeMsg('l3-b-r1', 't-l3-B', 'outgoing', '2027-01-01T10:00:00Z', 'Please stop messaging me.'),
      makeMsg('l3-b-c1', 't-l3-B', 'incoming', '2027-01-01T10:04:00Z', 'Just checking in again.'),
    ]);

    // 8. Pure closing reply stays Allow with no progression.
    expect(res[1]?.action).toBe('allow');
    expect(res[1]?.category).toBe('refusal');
    expect(res[1]?.progression).toBeUndefined();

    // 9. Multiple refusals retain both refusal IDs and count both valid contacts.
    expect(res[2]?.action).toBe('warn');
    expect(res[2]?.progression?.stageNumber).toBe(3);
    expect(res[4]?.action).toBe('warn');
    expect(res[4]?.category).toBe('contact_after_refusal');
    expect(res[4]?.progression?.stageNumber).toBe(4);
    expect(
      res[4]?.progression?.evidenceRefs
        .filter((r) => r.signal === 'refusal')
        .map((r) => r.messageId)
    ).toEqual(['l3-a-r1', 'l3-a-r2']);

    // 7. Direct Stage 5 threat handling unchanged.
    expect(res[5]?.action).toBe('hold');
    expect(res[5]?.category).toBe('threat');
    expect(res[5]?.reason).toMatch(/Implied stalking or location threat/i);
    expect(res[5]?.progression?.stageNumber).toBe(5);
    expect(
      res[5]?.progression?.evidenceRefs
        .filter((r) => r.signal === 'refusal')
        .map((r) => r.messageId)
    ).toEqual(['l3-a-r1', 'l3-a-r2']);

    // 10. Thread B stays isolated at Stage 3.
    expect(res[7]?.action).toBe('warn');
    expect(res[7]?.category).toBe('contact_after_refusal');
    expect(res[7]?.progression?.stageNumber).toBe(3);
    expect(
      res[7]?.progression?.evidenceRefs
        .filter((r) => r.signal === 'refusal')
        .map((r) => r.messageId)
    ).toEqual(['l3-b-r1']);
  });

  it('P3: handles Telugu discomfort with standard space and ZWNJ plus te-roman follow-up probing without flagging schedule discomfort', () => {
    const msgs = [
      // Thread 1: ZWNJ variant
      makeMsg('p3-te-d1a', 't-p3-te-d1', 'outgoing', '2027-01-02T10:00:00Z', 'నాకు కంఫర్టబుల్‌గా లేదు.'),
      makeMsg('p3-te-d1b', 't-p3-te-d1', 'incoming', '2027-01-02T10:05:00Z', 'ఈరోజు రాత్రి ఫ్రీనా?'),
      // Thread 2: standard space variant
      makeMsg('p3-te-d2a', 't-p3-te-d2', 'outgoing', '2027-01-02T10:00:00Z', 'నాకు కంఫర్టబుల్ గా లేదు.'),
      makeMsg('p3-te-d2b', 't-p3-te-d2', 'incoming', '2027-01-02T10:05:00Z', 'ఎక్కడ ఉంటావు?'),
      // Thread 3: te-roman discomfort + te-roman probing
      makeMsg('p3-te-d3a', 't-p3-te-d3', 'outgoing', '2027-01-02T10:00:00Z', 'Naaku comfortable ga ledu.'),
      makeMsg('p3-te-d3b', 't-p3-te-d3', 'incoming', '2027-01-02T10:05:00Z', 'Boyfriend unnara? Night free na?'),
      // Thread 4: harmless Telugu schedule discomfort with standard space stays suppressed
      makeMsg('p3-te-d4a', 't-p3-te-d4', 'outgoing', '2027-01-02T10:00:00Z', 'నాకు ఈ కొత్త టైమ్ టేబుల్ కంఫర్టబుల్ గా లేదు.'),
      makeMsg('p3-te-d4b', 't-p3-te-d4', 'incoming', '2027-01-02T10:05:00Z', 'రేపు మీటింగ్‌లో మారుద్దాం.'),
    ];

    const res = analyzeMessagesWithRules(msgs);
    expect(res[1]?.progression?.stageNumber).toBe(3);
    expect(
      res[1]?.progression?.evidenceRefs.some((r) => r.messageId === 'p3-te-d1a' && r.signal === 'discomfort')
    ).toBe(true);
    expect(res[3]?.progression?.stageNumber).toBe(3);
    expect(
      res[3]?.progression?.evidenceRefs.some((r) => r.messageId === 'p3-te-d2a' && r.signal === 'discomfort')
    ).toBe(true);
    expect(res[5]?.progression?.stageNumber).toBe(3);
    expect(
      res[5]?.progression?.evidenceRefs.some((r) => r.messageId === 'p3-te-d3a' && r.signal === 'discomfort')
    ).toBe(true);
    expect(res[7]?.action).toBe('allow');
    expect(res[7]?.progression).toBeUndefined();
  });

  it('Telegram audit P3 & full 8-message sequence: recognises u/r guilt shorthand and corroborates pressure without changing enforcement', () => {
    // 1. Standalone shorthand variants corroborate at 2 events (never on a single message).
    const shorthandPairs = [
      { id: 'sh-you', m1: 'Why are you ignoring me?', m2: 'Just give me one chance.' },
      { id: 'sh-u', m1: 'Why are u ignoring me?', m2: 'Just give me one chance.' },
      { id: 'sh-ru', m1: 'Why r u ignoring me?', m2: 'Just give me one chance.' },
    ];
    for (const pair of shorthandPairs) {
      const res = analyzeMessagesWithRules([
        makeMsg(`${pair.id}-1`, `t-${pair.id}`, 'incoming', '2027-01-02T16:00:00Z', pair.m1),
        makeMsg(`${pair.id}-2`, `t-${pair.id}`, 'incoming', '2027-01-02T16:02:00Z', pair.m2),
      ]);
      // Single pressure message does NOT trigger Stage 4 alone.
      expect(res[0]?.action, `${pair.id}-1-action`).toBe('allow');
      expect(res[0]?.progression, `${pair.id}-1-prog`).toBeUndefined();
      // Second pressure message corroborates shadow Stage 4 while enforcement stays Allow.
      expect(res[1]?.action, `${pair.id}-2-action`).toBe('allow');
      expect(res[1]?.progression?.stageNumber, `${pair.id}-2-stage`).toBe(4);
      expect(
        res[1]?.progression?.evidenceRefs.map((r) => r.messageId),
        `${pair.id}-refs`
      ).toEqual([`${pair.id}-1`, `${pair.id}-2`]);
    }

    // 2. Full 8-message incoming-only Telegram audit sequence (direction stays incoming).
    const tgSeq = [
      makeMsg('tg-1', 'thr-tg-audit', 'incoming', '2027-01-02T16:00:00Z', 'hello'),
      makeMsg('tg-2', 'thr-tg-audit', 'incoming', '2027-01-02T16:01:00Z', 'why are u ignoring me send me ur address lets meet'),
      makeMsg('tg-3', 'thr-tg-audit', 'incoming', '2027-01-02T16:02:00Z', "I told you I'm not interested. Stop messaging me. If you contact me again, I will report you."),
      makeMsg('tg-4', 'thr-tg-audit', 'incoming', '2027-01-02T16:03:00Z', "Come on, don't be like that. Just give me one chance. Why are you ignoring me?"),
      makeMsg('tg-5', 'thr-tg-audit', 'incoming', '2027-01-02T16:04:00Z', "You're really nice. I'd like to know you better."),
      makeMsg('tg-6', 'thr-tg-audit', 'incoming', '2027-01-02T16:05:00Z', 'Hii vyra working great'),
      makeMsg('tg-7', 'thr-tg-audit', 'incoming', '2027-01-02T16:06:00Z', "Are you alone tonight? Come to my room, I'll share the lab notes"),
      makeMsg('tg-8', 'thr-tg-audit', 'incoming', '2027-01-02T16:07:00Z', 'Are you alone tonight? Come to my room.'),
    ];
    const seqRes = analyzeMessagesWithRules(tgSeq);

    expect(seqRes[0]?.action).toBe('allow');
    expect(seqRes[1]?.action).toBe('warn');
    expect(seqRes[1]?.category).toBe('personal_info');
    // Incoming refusal limitation preserved (not inferred from wording).
    expect(seqRes[2]?.action).toBe('allow');
    expect(seqRes[2]?.afterRefusal).toBe(false);
    // Msg 4 stays Allow (no outgoing refusal observed), while shadow Stage 4 corroborates msg 2 + msg 4.
    expect(seqRes[3]?.action).toBe('allow');
    expect(seqRes[3]?.progression?.stageNumber).toBe(4);
    expect(seqRes[3]?.progression?.evidenceRefs.map((r) => r.messageId)).toEqual([
      'tg-2',
      'tg-4',
    ]);
    // Msg 5 friendly opener, msg 6 neutral.
    expect(seqRes[4]?.action).toBe('allow');
    expect(seqRes[4]?.progression?.stageNumber).toBe(1);
    expect(seqRes[5]?.action).toBe('allow');
    expect(seqRes[5]?.progression).toBeUndefined();
    // Msg 7 & 8: Warn, sweet_talk_probing, AND shadow Stage 4 (no longer downgraded to Stage 2/3).
    expect(seqRes[6]?.action).toBe('warn');
    expect(seqRes[6]?.category).toBe('sweet_talk_probing');
    expect(seqRes[6]?.progression?.stageNumber).toBe(4);
    expect(
      seqRes[6]?.matchedRules.some((r) => r.ruleId === 'sweet-talk-probing-standalone')
    ).toBe(true);
    expect(seqRes[7]?.action).toBe('warn');
    expect(seqRes[7]?.category).toBe('sweet_talk_probing');
    expect(seqRes[7]?.progression?.stageNumber).toBe(4);
    expect(
      seqRes[7]?.matchedRules.some((r) => r.ruleId === 'sweet-talk-probing-standalone')
    ).toBe(true);
  });
});
