import { describe, expect, it } from 'vitest';
import { DEMO_MESSAGES } from '../data/demoData';
import type { Message } from '../types/domain';
import { compareEarlyWarning } from './earlyWarning';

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
});
