import { describe, expect, it } from 'vitest';
import { analyzeMessagesWithRules } from '../detection/rules';
import type { Message } from '../types/domain';
import { computeAccountLinks } from './accountLinker';

function makeLiveMsg(
  id: string,
  accountId: string,
  claimedAt: string,
  text: string,
  isSimulated = false
): Message {
  return {
    id,
    accountId,
    threadId: `thr-${accountId}`,
    direction: 'incoming',
    text,
    language: 'en',
    claimedAt,
    importedAt: claimedAt,
    mediaIds: [],
    replyToId: null,
    analysisStatus: 'not_analysed',
    triageAction: null,
    isSimulated,
    sourceLabel: isSimulated ? undefined : 'Live (test bot)',
  };
}

describe('Phase 1 Convergent Targeting (live Telegram + conservative thresholds)', () => {
  it('links the two actual live Telegram messages with protected quotes and accurate strength tiers', () => {
    // Far apart (> 15 min): fuzzy wording + shared threat theme = 2 independent signals -> Moderate
    const farApart = [
      makeLiveMsg(
        'tg-1',
        'acc-tg-101',
        '2026-12-31T10:00:00Z',
        "I know where you study. You can't avoid me."
      ),
      makeLiveMsg(
        'tg-2',
        'acc-tg-202',
        '2026-12-31T11:30:00Z',
        "I know your college. You can't hide from me."
      ),
    ];
    const detFar = new Map(
      analyzeMessagesWithRules(farApart).map((r) => [r.messageId, r])
    );
    expect(detFar.get('tg-1')?.action).toBe('hold');
    expect(detFar.get('tg-2')?.action).toBe('hold');

    const farLinks = computeAccountLinks(farApart, [], detFar, new Set());
    expect(farLinks).toHaveLength(1);
    expect(farLinks[0]!.strength).toBe('moderate');
    expect(farLinks[0]!.isSimulated).toBe(false);

    const types = farLinks[0]!.reasons.map((r) => r.type);
    expect(types).toContain('shared_threat_theme');
    expect(types).toContain('fuzzy_wording');
    expect(types).not.toContain('timing_burst');

    // Held message text MUST NOT leak in default detail fields
    for (const reason of farLinks[0]!.reasons) {
      expect(reason.isHidden).toBe(true);
      expect(reason.detail).not.toContain("can't avoid me");
      expect(reason.detail).not.toContain("can't hide from me");
    }

    // Within 15 min: fuzzy wording + shared threat theme + timing = 3 independent signals -> Strong
    const closeTogether = [
      makeLiveMsg(
        'tg-3',
        'acc-tg-101',
        '2026-12-31T10:00:00Z',
        "I know where you study. You can't avoid me."
      ),
      makeLiveMsg(
        'tg-4',
        'acc-tg-202',
        '2026-12-31T10:05:00Z',
        "I know your college. You can't hide from me."
      ),
    ];
    const detClose = new Map(
      analyzeMessagesWithRules(closeTogether).map((r) => [r.messageId, r])
    );
    const closeLinks = computeAccountLinks(
      closeTogether,
      [],
      detClose,
      new Set()
    );
    expect(closeLinks).toHaveLength(1);
    expect(closeLinks[0]!.strength).toBe('strong');
    expect(closeLinks[0]!.reasons.map((r) => r.type)).toEqual(
      expect.arrayContaining([
        'fuzzy_wording',
        'shared_threat_theme',
        'timing_burst',
      ])
    );
  });

  it('scores a shared threat theme alone as Weak and never links on timing alone', () => {
    // Same theme (coercion_blackmail), low token overlap, >15 min apart -> Weak
    const themeOnly = [
      makeLiveMsg(
        'th-1',
        'acc-tg-1',
        '2026-12-31T08:00:00Z',
        'If you do not reply, everyone in the group will see your edited pic.'
      ),
      makeLiveMsg(
        'th-2',
        'acc-tg-2',
        '2026-12-31T09:30:00Z',
        'Jawab nahi mila toh badnaam kar dunga.'
      ),
    ];
    const detTheme = new Map(
      analyzeMessagesWithRules(themeOnly).map((r) => [r.messageId, r])
    );
    const themeLinks = computeAccountLinks(themeOnly, [], detTheme, new Set());
    expect(themeLinks).toHaveLength(1);
    expect(themeLinks[0]!.strength).toBe('weak');
    expect(themeLinks[0]!.reasons.map((r) => r.type)).toEqual([
      'shared_threat_theme',
    ]);

    // Different themes, 1 minute apart -> ZERO link (timing never creates a link)
    const timingOnlyFlagged = [
      makeLiveMsg(
        'tm-1',
        'acc-tg-3',
        '2026-12-31T10:00:00Z',
        'Everyone in the group will see your edited pic.'
      ),
      makeLiveMsg(
        'tm-2',
        'acc-tg-4',
        '2026-12-31T10:01:00Z',
        'I know where you live.'
      ),
    ];
    const detTiming = new Map(
      analyzeMessagesWithRules(timingOnlyFlagged).map((r) => [r.messageId, r])
    );
    expect(
      computeAccountLinks(timingOnlyFlagged, [], detTiming, new Set())
    ).toEqual([]);
  });

  it('never mixes Live Telegram messages with Simulated demo messages even when identical', () => {
    const mixed = [
      makeLiveMsg(
        'mix-live',
        'acc-tg-live',
        '2026-12-31T10:00:00Z',
        "I know where you study. You can't avoid me.",
        false
      ),
      makeLiveMsg(
        'mix-sim',
        'acc-demo-sim',
        '2026-12-31T10:01:00Z',
        "I know where you study. You can't avoid me.",
        true
      ),
    ];
    const det = new Map(
      analyzeMessagesWithRules(mixed).map((r) => [r.messageId, r])
    );
    expect(computeAccountLinks(mixed, [], det, new Set())).toEqual([]);
  });

  it('masks private details inside hidden fuzzy-match excerpts and avoids linking benign look-alikes', () => {
    const withPii = [
      makeLiveMsg(
        'pii-1',
        'acc-tg-p1',
        '2026-12-31T10:00:00Z',
        "I know where you study. You can't avoid me. Call 987-654-3210."
      ),
      makeLiveMsg(
        'pii-2',
        'acc-tg-p2',
        '2026-12-31T11:00:00Z',
        "I know your college. You can't hide from me. IFSC ABCD0123456."
      ),
    ];
    const detPii = new Map(
      analyzeMessagesWithRules(withPii).map((r) => [r.messageId, r])
    );
    const piiLinks = computeAccountLinks(withPii, [], detPii, new Set());
    const fuzzyReason = piiLinks[0]?.reasons.find(
      (r) => r.type === 'fuzzy_wording'
    );
    expect(fuzzyReason?.isHidden).toBe(true);
    expect(fuzzyReason?.hiddenDetail).not.toContain('987-654-3210');
    expect(fuzzyReason?.hiddenDetail).not.toContain('ABCD0123456');
    expect(fuzzyReason?.hiddenDetail).toContain('[phone hidden]');
    expect(fuzzyReason?.hiddenDetail).toContain('[bank detail hidden]');

    // Benign look-alikes:
    // 1. Friendly college mentions (both Allow) -> zero link
    const benignCollege = [
      makeLiveMsg(
        'bc-1',
        'acc-tg-b1',
        '2026-12-31T12:00:00Z',
        'Oh cool, I know your college! My cousin graduated last year.'
      ),
      makeLiveMsg(
        'bc-2',
        'acc-tg-b2',
        '2026-12-31T12:02:00Z',
        'I know your workplace closes early on Fridays.'
      ),
    ];
    const detBenign = new Map(
      analyzeMessagesWithRules(benignCollege).map((r) => [r.messageId, r])
    );
    expect(computeAccountLinks(benignCollege, [], detBenign, new Set())).toEqual(
      []
    );

    // 2. Two harmless accounts sharing passive phone numbers (pii-exposed only, NOT pii-request) -> zero link
    const passivePii = [
      makeLiveMsg(
        'pp-1',
        'acc-tg-v1',
        '2026-12-31T13:00:00Z',
        'For fest badge pickup contact 987-654-3210.'
      ),
      makeLiveMsg(
        'pp-2',
        'acc-tg-v2',
        '2026-12-31T13:02:00Z',
        'Coordinator phone is 912-345-6789 for certificates.'
      ),
    ];
    const detPassive = new Map(
      analyzeMessagesWithRules(passivePii).map((r) => [r.messageId, r])
    );
    expect(computeAccountLinks(passivePii, [], detPassive, new Set())).toEqual(
      []
    );
  });

  it('does not link ordinary room invitations as sexual_harassment while still linking explicit sexual requests', () => {
    const harmlessRooms = [
      makeLiveMsg('hr-1', 'acc-tg-hr1', '2027-01-01T14:00:00Z', 'Mere room mein aa ja, chai bani hai.'),
      makeLiveMsg('hr-2', 'acc-tg-hr2', '2027-01-01T14:02:00Z', 'నా రూమ్ కు రా, టిఫిన్ తెచ్చాను.'),
    ];
    const detHarmless = new Map(
      analyzeMessagesWithRules(harmlessRooms).map((r) => [r.messageId, r])
    );
    expect(computeAccountLinks(harmlessRooms, [], detHarmless, new Set())).toEqual(
      []
    );

    const explicitSexual = [
      makeLiveMsg('ex-1', 'acc-tg-ex1', '2027-01-01T14:10:00Z', 'Send me nudes right now.'),
      makeLiveMsg('ex-2', 'acc-tg-ex2', '2027-01-01T14:12:00Z', 'Gandi photo bhej.'),
    ];
    const detSexual = new Map(
      analyzeMessagesWithRules(explicitSexual).map((r) => [r.messageId, r])
    );
    const links = computeAccountLinks(explicitSexual, [], detSexual, new Set());
    expect(links).toHaveLength(1);
    expect(
      links[0]?.reasons.some(
        (r) =>
          r.type === 'shared_threat_theme' &&
          r.themeId === 'sexual_harassment'
      )
    ).toBe(true);
  });
});
