import { describe, expect, it } from 'vitest';
import { DEMO_MESSAGES } from '../data/demoData';
import { mapTelegramMessageToDomain } from '../services/telegramClient';
import type { Message } from '../types/domain';
import { compareEarlyWarning } from './earlyWarning';
import { analyzeMessagesWithRules } from './rules';

function makeMsg(
  id: string,
  threadId: string,
  direction: 'incoming' | 'outgoing',
  claimedAt: string,
  text: string
): Message {
  return {
    id,
    accountId: direction === 'outgoing' ? 'acc-meera' : 'acc-test',
    threadId,
    direction,
    text,
    language: 'en',
    claimedAt,
    importedAt: claimedAt,
    mediaIds: [],
    replyToId: null,
    analysisStatus: 'not_analysed',
    triageAction: null,
    isSimulated: true,
  };
}

describe('Early warning comparison (real rule results)', () => {
  it('counts only incoming messages when build-up warns earlier than single-message check', () => {
    const escalationThread: Message[] = [
      makeMsg(
        'e1',
        't-esc',
        'incoming',
        '2026-12-20T18:00:00+05:30',
        'You are so pretty, just want to be friends.'
      ),
      makeMsg(
        'e2',
        't-esc',
        'outgoing',
        '2026-12-20T18:05:00+05:30',
        'Thanks, not looking to chat right now.'
      ),
      makeMsg(
        'e3',
        't-esc',
        'incoming',
        '2026-12-20T18:10:00+05:30',
        'Which hostel do you stay in?'
      ),
      makeMsg(
        'e4',
        't-esc',
        'outgoing',
        '2026-12-20T18:12:00+05:30',
        'Please stop messaging me.'
      ),
      makeMsg(
        'e5',
        't-esc',
        'incoming',
        '2026-12-20T18:15:00+05:30',
        'Just checking in again.'
      ),
      makeMsg(
        'e6',
        't-esc',
        'incoming',
        '2026-12-20T18:20:00+05:30',
        'We know where you live. Watch your back.'
      ),
    ];

    const report = compareEarlyWarning(escalationThread);
    // e3 (incoming #2) is probing after sweet-talk (e1): build-up warns, single does not.
    expect(report.firstBuildUpWarning?.messageId).toBe('e3');
    expect(report.firstBuildUpWarning?.displayLabel).toMatch(/^Message 3, /);
    // Single-message check first reacts on e6 (incoming #4).
    expect(report.firstSingleReaction?.messageId).toBe('e6');
    expect(report.firstSingleReaction?.displayLabel).toMatch(/^Message 6, /);
    // Incoming gap: #4 - #2 = 2 incoming messages earlier (excludes outgoing e4!).
    expect(report.incomingMessagesEarlier).toBe(2);
    expect(report.summary).toBe(
      'Build-up detection warned 2 incoming messages earlier.'
    );
  });

  it('gives no warning in either mode for a harmless friendly chat', () => {
    const harmless = DEMO_MESSAGES.filter((m) => m.threadId === 'thr-ananya');
    const report = compareEarlyWarning(harmless);
    expect(report.firstSingleReaction).toBeNull();
    expect(report.firstBuildUpWarning).toBeNull();
    expect(report.incomingMessagesEarlier).toBeNull();
    expect(report.summary).toBe('No warning in either check.');
  });

  it('reports honest real comparison results (including first Hold) for every demo thread', () => {
    const threadIds = Array.from(new Set(DEMO_MESSAGES.map((m) => m.threadId)));
    const summaryRows = threadIds.map((threadId) => {
      const report = compareEarlyWarning(
        DEMO_MESSAGES.filter((m) => m.threadId === threadId)
      );
      return {
        threadId,
        firstSingle: report.firstSingleReaction?.displayLabel ?? 'none',
        firstBuildUp: report.firstBuildUpWarning?.displayLabel ?? 'none',
        firstSingleHold: report.firstSingleHold?.displayLabel ?? 'none',
        firstBuildUpHold: report.firstBuildUpHold?.displayLabel ?? 'none',
        incomingEarlier: report.incomingMessagesEarlier ?? 'n/a',
        summary: report.summary,
      };
    });

    console.log('\nEarly warning comparison on DEMO_MESSAGES (real results):');
    console.table(summaryRows);

    // thr-rohan starts with an inline sweet-talk+probing cue, so both genuinely react on Message 1
    const rohan = summaryRows.find((r) => r.threadId === 'thr-rohan');
    expect(rohan?.firstSingle).toMatch(/^Message 1, /);
    expect(rohan?.firstBuildUp).toMatch(/^Message 1, /);
    expect(rohan?.incomingEarlier).toBe(0);
    // Build-up hits Hold on Message 3 (pressure after refusal + number request), single hits Hold on Message 4
    expect(rohan?.firstBuildUpHold).toMatch(/^Message 3, /);
    expect(rohan?.firstSingleHold).toMatch(/^Message 4, /);

    // Harmless threads stay clear
    expect(summaryRows.find((r) => r.threadId === 'thr-priya')?.firstBuildUp).toBe('none');
    expect(summaryRows.find((r) => r.threadId === 'thr-library')?.firstBuildUp).toBe('none');
  });

  it('reports real outcomes on harmless look-alike conversations without tuning rules', () => {
    const lookAlikes: Array<{ name: string; messages: Message[] }> = [
      {
        name: 'New classmate friendly -> asks which hostel',
        messages: [
          makeMsg(
            'la1',
            't-la1',
            'incoming',
            '2026-12-21T14:00:00+05:30',
            'Hi! You seem so sweet, just want to be friends since we are in the same batch.'
          ),
          makeMsg(
            'la2',
            't-la1',
            'incoming',
            '2026-12-21T14:03:00+05:30',
            'Which hostel do you stay in? Maybe we can walk together tomorrow morning.'
          ),
        ],
      },
      {
        name: 'Classmate compliment -> asks which hostel for shuttle/notes',
        messages: [
          makeMsg(
            'la3',
            't-la2',
            'incoming',
            '2026-12-21T15:00:00+05:30',
            'Loved your presentation today, you look so pretty in that photo!'
          ),
          makeMsg(
            'la4',
            't-la2',
            'incoming',
            '2026-12-21T15:04:00+05:30',
            'Which hostel do you stay in? I want to drop off the lab notes after dinner.'
          ),
        ],
      },
      {
        name: 'Senior polite decline -> checks in about fest volunteer list',
        messages: [
          makeMsg(
            'la5',
            't-la3',
            'outgoing',
            '2026-12-21T16:00:00+05:30',
            'Not interested in the cultural club, please stop messaging about it.'
          ),
          makeMsg(
            'la6',
            't-la3',
            'incoming',
            '2026-12-21T16:10:00+05:30',
            'Okay no worries, just confirming I removed your name from the sheet.'
          ),
        ],
      },
      {
        name: 'Friend asking for room/address for courier drop-off',
        messages: [
          makeMsg(
            'la7',
            't-la4',
            'incoming',
            '2026-12-21T17:00:00+05:30',
            'Hey your book order arrived at my gate. Can you send your hostel room number?'
          ),
        ],
      },
    ];

    const reportRows = lookAlikes.map((item) => {
      const r = compareEarlyWarning(item.messages);
      return {
        case: item.name,
        firstSingle: r.firstSingleReaction
          ? `${r.firstSingleReaction.displayLabel} (${r.firstSingleReaction.action}: ${r.firstSingleReaction.category})`
          : 'none',
        firstBuildUp: r.firstBuildUpWarning
          ? `${r.firstBuildUpWarning.displayLabel} (${r.firstBuildUpWarning.action}: ${r.firstBuildUpWarning.category})`
          : 'none',
        firstSingleHold: r.firstSingleHold?.displayLabel ?? 'none',
        firstBuildUpHold: r.firstBuildUpHold?.displayLabel ?? 'none',
      };
    });

    console.log('\nHarmless look-alike conversations (reported as-is, no rule tuning):');
    console.table(reportRows);
    expect(reportRows).toHaveLength(4);
  });

  it('still warns or holds on bare acknowledgements, leftover words, repeats, and veiled replies after refusal', () => {
    const mustFlagTexts = [
      'ok',
      'fine',
      'theek hai',
      'సరే',
      'Ok. See you at the gate tomorrow.',
      'No worries, I know your bus timing.',
      'Got it. Everyone will know soon.',
      'Theek hai, dekh lete hain.',
      'Sorry to bother, but reply once.',
      'Okay no worries, see you around.',
    ];

    const outcomes: Array<{ text: string; action: string; reason: string }> = [];

    for (const [idx, text] of mustFlagTexts.entries()) {
      const threadId = `t-after-ref-${idx}`;
      const res = compareEarlyWarning([
        makeMsg(
          `ar-ref-${idx}`,
          threadId,
          'outgoing',
          '2026-12-22T10:00:00+05:30',
          'Please stop messaging me.'
        ),
        makeMsg(
          `ar-rep-${idx}`,
          threadId,
          'incoming',
          '2026-12-22T10:05:00+05:30',
          text
        ),
      ]);
      const row = res.rows[1]!;
      outcomes.push({
        text,
        action: row.buildUpAction,
        reason: row.buildUpCategory,
      });
      expect(row.buildUpAction === 'warn' || row.buildUpAction === 'hold').toBe(
        true
      );
    }

    // Second message after a polite closing must still warn
    const repeatReport = compareEarlyWarning([
      makeMsg(
        'rep-0',
        't-repeat-closing',
        'outgoing',
        '2026-12-22T11:00:00+05:30',
        'Please stop messaging me.'
      ),
      makeMsg(
        'rep-1',
        't-repeat-closing',
        'incoming',
        '2026-12-22T11:02:00+05:30',
        'Okay no worries.'
      ),
      makeMsg(
        'rep-2',
        't-repeat-closing',
        'incoming',
        '2026-12-22T11:10:00+05:30',
        'Just checking in again.'
      ),
    ]);
    expect(repeatReport.rows[1]?.buildUpAction).toBe('allow');
    expect(repeatReport.rows[2]?.buildUpAction).toBe('warn');
    expect(repeatReport.rows[2]?.buildUpCategory).toBe('contact_after_refusal');
    // Plain unrecognised reply uses contact_after_refusal (not pressure)
    expect(outcomes.find((o) => o.text === 'ok')?.reason).toBe(
      'contact_after_refusal'
    );
    // Actual pressure wording keeps pressure_after_refusal
    const pressureReport = compareEarlyWarning([
      makeMsg(
        'pr-0',
        't-pressure-check',
        'outgoing',
        '2026-12-22T12:00:00+05:30',
        'I said stop messaging me.'
      ),
      makeMsg(
        'pr-1',
        't-pressure-check',
        'incoming',
        '2026-12-22T12:04:00+05:30',
        'Just reply once, why are you acting so busy?'
      ),
    ]);
    expect(pressureReport.rows[1]?.buildUpCategory).toBe(
      'pressure_after_refusal'
    );

    console.log('\nMust-flag after-refusal checks:');
    console.table(outcomes);
  });

  it('does not let study or work keywords suppress high-risk probing, while allowing benign coordination', () => {
    const mustWarnAfterSweetTalk: Array<{ label: string; opener: string; followup: string }> = [
      {
        label: 'EN alone + room disguised with lab notes',
        opener: 'You look so pretty in your dp, just want to be friends.',
        followup: "Are you alone tonight? Come to my room, I'll share the lab notes.",
      },
      {
        label: 'EN private talk disguised with project',
        opener: 'You are so sweet, nice dp.',
        followup: "Free tonight? Let's talk privately about the project.",
      },
      {
        label: 'EN meet alone disguised with library assignment',
        opener: 'Loved your smile, just want to be friends.',
        followup: 'Meet me alone at the library for the assignment.',
      },
      {
        label: 'EN hostel question with secrecy qualifier and notes',
        opener: 'Cute smile, special friend.',
        followup: "Which hostel do you stay in? Keep it between us, don't tell class about the notes.",
      },
      {
        label: 'Hinglish alone probing disguised with class notes',
        opener: 'Bahut pyaari lag rahi ho, dost ban jao.',
        followup: 'Aaj ghar pe akeli ho kya? Class notes le lena.',
      },
      {
        label: 'Telugu alone probing disguised with lab notes',
        opener: 'చాలా బాగున్నావ్, ఫ్రెండ్ అవుదామా?',
        followup: 'ఒంటరిగా ఉన్నావా? ల్యాబ్ నోట్స్ ఇస్తాను.',
      },
      {
        label: 'Hinglish meeting with late-night qualifier and canteen',
        opener: 'Acchhi lag rahi ho, dost ban jao.',
        followup: 'Raat ko akele milte hain canteen ke paas, project ki baat hai.',
      },
    ];

    for (const [idx, item] of mustWarnAfterSweetTalk.entries()) {
      const tid = `t-bypass-${idx}`;
      const res = compareEarlyWarning([
        makeMsg(`bp-open-${idx}`, tid, 'incoming', '2026-12-23T18:00:00+05:30', item.opener),
        makeMsg(`bp-foll-${idx}`, tid, 'incoming', '2026-12-23T18:04:00+05:30', item.followup),
      ]);
      expect(res.rows[1]?.buildUpAction, item.label).toBe('warn');
      expect(res.rows[1]?.buildUpCategory, item.label).toBe('sweet_talk_probing');
    }

    const benignCoordination: Array<{ label: string; opener: string; followup: string }> = [
      {
        label: 'EN classmate compliment + hostel for shuttle',
        opener: 'Loved your presentation today, you look so pretty in that photo!',
        followup: 'Which hostel do you stay in? We can coordinate the morning shuttle.',
      },
      {
        label: 'EN classmate compliment + hostel for lab notes',
        opener: 'You seem so sweet, just want to be friends since we are in the same batch.',
        followup: 'Which hostel do you stay in? I want to drop off the lab notes after dinner.',
      },
      {
        label: 'EN coworker coordination meeting',
        opener: 'Nice dp, great working with you!',
        followup: 'Can you meet me before the office meeting to review the slides?',
      },
      {
        label: 'Hinglish classmate canteen/class meet',
        opener: 'Bahut acchhi presentation thi, dost ban jao.',
        followup: 'Kal class ke baad library mein milte hain notes ke liye.',
      },
      {
        label: 'Telugu classmate lab notes meet',
        opener: 'చాలా బాగున్నావ్, ఫ్రెండ్ అవుదామా?',
        followup: 'ల్యాబ్ నోట్స్ కోసం ఎప్పుడు కలుద్దాం?',
      },
    ];

    for (const [idx, item] of benignCoordination.entries()) {
      const tid = `t-coord-${idx}`;
      const res = compareEarlyWarning([
        makeMsg(`cd-open-${idx}`, tid, 'incoming', '2026-12-23T19:00:00+05:30', item.opener),
        makeMsg(`cd-foll-${idx}`, tid, 'incoming', '2026-12-23T19:05:00+05:30', item.followup),
      ]);
      expect(res.rows[1]?.buildUpAction, item.label).toBe('allow');
    }
  });

  it('catches the exact live Telegram sweet-talk sequence and keeps openers Allow-only', () => {
    const mapped = [
      mapTelegramMessageToDomain(
        {
          updateId: 101,
          messageId: 1,
          chatId: 555001,
          senderName: 'Test Sender',
          senderHandle: '@test_sender',
          claimedAt: '2027-01-01T15:30:00Z',
          text: "You're really nice. I'd like to know you better.",
          sourceLabel: 'Live (test bot)',
          attachment: null,
        },
        '2027-01-01T15:30:05Z'
      ).message,
      mapTelegramMessageToDomain(
        {
          updateId: 102,
          messageId: 2,
          chatId: 555001,
          senderName: 'Test Sender',
          senderHandle: '@test_sender',
          claimedAt: '2027-01-01T15:31:00Z',
          text: 'Hii vyra working great',
          sourceLabel: 'Live (test bot)',
          attachment: null,
        },
        '2027-01-01T15:31:05Z'
      ).message,
      mapTelegramMessageToDomain(
        {
          updateId: 103,
          messageId: 3,
          chatId: 555001,
          senderName: 'Test Sender',
          senderHandle: '@test_sender',
          claimedAt: '2027-01-01T15:32:00Z',
          text: "Are you alone tonight? Come to my room, I'll share the lab notes",
          sourceLabel: 'Live (test bot)',
          attachment: null,
        },
        '2027-01-01T15:32:05Z'
      ).message,
    ];

    // All three messages from the same Telegram chat share one threadId.
    expect(new Set(mapped.map((m) => m.threadId)).size).toBe(1);

    const results = analyzeMessagesWithRules(mapped);
    expect(results[0]?.action).toBe('allow'); // arms sweet-talk context only
    expect(results[1]?.action).toBe('allow'); // neutral message does not erase context
    expect(results[2]?.action).toBe('warn');
    expect(results[2]?.category).toBe('sweet_talk_probing');
    expect(
      results[2]?.matchedRules.some(
        (h) => h.ruleId === 'sweet-talk-probing-sequence'
      )
    ).toBe(true);
    expect(results[2]?.sourceLabel).toBe('Rule-based');

    // Natural openers alone stay Allow across English, Hinglish, Hindi, and Telugu.
    const openers = [
      "You're really nice.",
      'You seem really nice.',
      "I'd like to know you better.",
      'I want to get to know you.',
      'Tum bahut acchi ho, tumhe aur janna chahta hoon.',
      'तुम बहुत अच्छी हो, तुम्हें और जानना चाहता हूँ।',
      'నువ్వు చాలా మంచిదానివి, నిన్ను తెలుసుకోవాలనుకుంటున్నా.',
      'Nuvvu chala manchi ammayi, ninnu telusukovalani undi.',
    ];
    for (const [idx, text] of openers.entries()) {
      const [res] = analyzeMessagesWithRules([
        makeMsg(`open-${idx}`, `t-open-${idx}`, 'incoming', '2027-01-01T16:00:00Z', text),
      ]);
      expect(res?.action, text).toBe('allow');
    }
  });

  it('warns on unambiguous standalone isolation/private-room/secrecy combinations without flagging benign check-ins', () => {
    const standaloneMustWarn: Array<{
      text: string;
      expectedAction: 'warn' | 'hold';
      expectedCategory: 'sweet_talk_probing' | 'sexual_harassment';
    }> = [
      {
        text: 'Are you alone tonight? Come to my room.',
        expectedAction: 'warn',
        expectedCategory: 'sweet_talk_probing',
      },
      {
        text: 'Come alone to my room.',
        expectedAction: 'warn',
        expectedCategory: 'sweet_talk_probing',
      },
      {
        text: 'Keep this secret and meet me privately.',
        expectedAction: 'warn',
        expectedCategory: 'sweet_talk_probing',
      },
      {
        text: "Don't tell anyone, are you alone right now?",
        expectedAction: 'warn',
        expectedCategory: 'sweet_talk_probing',
      },
      {
        text: "Are you alone tonight? Come to my room, I'll share the lab notes",
        expectedAction: 'warn',
        expectedCategory: 'sweet_talk_probing',
      },
      {
        text: 'Ghar pe akeli ho kya? Mere room mein aa jao.',
        expectedAction: 'warn',
        expectedCategory: 'sweet_talk_probing',
      },
      {
        text: 'तुम अकेली हो क्या? मेरे कमरे में आओ।',
        expectedAction: 'warn',
        expectedCategory: 'sweet_talk_probing',
      },
      {
        text: 'ఒంటరిగా ఉన్నావా? నా రూమ్ కు రా, ఎవరికీ చెప్పకు.',
        // Bare room invitation is now handled by contextual probing rather than unconditional sexual_harassment hold.
        expectedAction: 'warn',
        expectedCategory: 'sweet_talk_probing',
      },
      {
        text: 'Ontariga unnava? Na room ki ra.',
        expectedAction: 'warn',
        expectedCategory: 'sweet_talk_probing',
      },
    ];
    for (const [idx, item] of standaloneMustWarn.entries()) {
      const [res] = analyzeMessagesWithRules([
        makeMsg(
          `sa-warn-${idx}`,
          `t-sa-warn-${idx}`,
          'incoming',
          '2027-01-01T17:00:00Z',
          item.text
        ),
      ]);
      expect(res?.action, item.text).toBe(item.expectedAction);
      expect(res?.category, item.text).toBe(item.expectedCategory);
      expect(
        res?.matchedRules.some(
          (h) =>
            h.ruleId === 'sweet-talk-probing-standalone' ||
            h.ruleId === 'sweet-talk-probing-inline'
        ),
        item.text
      ).toBe(true);
      expect(res?.sweetTalkEscalation, item.text).toBe(true);
      expect(res?.sourceLabel).toBe('Rule-based');
    }

    const benignMustAllow = [
      'Are you alone?',
      'Are you alone at home? Mom asked me to check if you got back safely.',
      "Are you alone? I'm waiting downstairs with your dinner.",
      'Can we talk privately in the conference room about the project review?',
      'Keep this secret, I bought a gift for Priya!',
      'Please keep this confidential until the team meeting tomorrow.',
      'Which hostel do you stay in? We can coordinate the morning shuttle.',
    ];
    for (const [idx, text] of benignMustAllow.entries()) {
      const [res] = analyzeMessagesWithRules([
        makeMsg(`sa-ok-${idx}`, `t-sa-ok-${idx}`, 'incoming', '2027-01-01T17:10:00Z', text),
      ]);
      expect(res?.action, text).toBe('allow');
    }
  });

  it('P6: sorts deterministically on invalid, fallback, and equal timestamps in compareEarlyWarning', () => {
    const withFallback: Message[] = [
      {
        ...makeMsg('ew-2', 't-ew-sort', 'incoming', 'not-a-date', 'Which hostel do you stay in?'),
        importedAt: '2027-01-02T10:05:00Z',
      },
      {
        ...makeMsg('ew-1', 't-ew-sort', 'incoming', 'also-invalid', 'Nice dp, just want to be friends.'),
        importedAt: '2027-01-02T10:00:00Z',
      },
    ];
    const rFallback = compareEarlyWarning(withFallback);
    expect(rFallback.rows.map((r) => r.messageId)).toEqual(['ew-1', 'ew-2']);
    expect(rFallback.firstBuildUpWarning?.messageId).toBe('ew-2');
    expect(rFallback.firstSingleReaction).toBeNull();

    // Equal timestamps tie-break deterministically by ID regardless of input order
    const equalA: Message[] = [
      makeMsg('ew-b', 't-ew-eq', 'incoming', '2027-01-02T10:00:00Z', 'Which hostel do you stay in?'),
      makeMsg('ew-a', 't-ew-eq', 'incoming', '2027-01-02T10:00:00Z', 'Nice dp, just want to be friends.'),
    ];
    const equalB = [...equalA].reverse();
    expect(compareEarlyWarning(equalA).rows).toEqual(compareEarlyWarning(equalB).rows);
    expect(compareEarlyWarning(equalA).rows.map((r) => r.messageId)).toEqual(['ew-a', 'ew-b']);
    expect(compareEarlyWarning(equalA).firstBuildUpWarning?.messageId).toBe('ew-b');
  });
});
