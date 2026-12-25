import { describe, expect, it } from 'vitest';
import { DEMO_MESSAGES } from '../data/demoData';
import { analyzeMessagesWithRules } from './rules';
import { evaluateRuleEngine } from './evaluate';
import { TEAM_TEST_SET } from './teamTestSet';
import { LABELLED_TEST_SET, testSetToMessages } from './testSet';

describe('Stage 3 rule-based detection and refusal tracking', () => {
  it('flags threats, coercion, personal-info requests, and refusal pressure on demo messages', () => {
    const results = analyzeMessagesWithRules(DEMO_MESSAGES);
    const byId = new Map(results.map((r) => [r.messageId, r]));

    // Harmless messages stay Allow
    expect(byId.get('msg-001')?.action).toBe('allow');
    expect(byId.get('msg-002')?.action).toBe('allow');
    expect(byId.get('msg-006')?.action).toBe('allow'); // print shop number look-alike
    expect(byId.get('msg-007')?.action).toBe('allow'); // Hindi library notice
    expect(byId.get('msg-014')?.action).toBe('allow');

    // Clear outgoing refusal is noted without holding/warning the user
    expect(byId.get('msg-004')?.category).toBe('refusal');
    expect(byId.get('msg-004')?.action).toBe('allow');

    // Incoming sweet-talk + probing
    expect(byId.get('msg-003')?.category).toBe('sweet_talk_probing');
    expect(byId.get('msg-003')?.action).toBe('warn');

    // Follow-up pressure after refusal escalates cleanly
    expect(byId.get('msg-005')?.afterRefusal).toBe(true);
    expect(byId.get('msg-005')?.action).toBe('hold');

    // Coercion / threats in Hinglish, Hindi, Telugu, English
    expect(byId.get('msg-008')?.action).toBe('hold');
    expect(byId.get('msg-009')?.action).toBe('hold');
    expect(byId.get('msg-010')?.action).toBe('hold');
    expect(byId.get('msg-011')?.action).toBe('hold');
    expect(byId.get('msg-012')?.action).toBe('warn');
    expect(byId.get('msg-013')?.action).toBe('hold');
    expect(byId.get('msg-015')?.action).toBe('hold');

    // Every result is labelled Rule-based with numeric timing
    for (const r of results) {
      expect(r.sourceLabel).toBe('Rule-based');
      expect(r.inferenceMs).toBeGreaterThanOrEqual(0);
    }
  });

  it('produces zero false alarms on harmless friendly chats in all languages', () => {
    const harmless = LABELLED_TEST_SET.filter(
      (item) => item.expectedAction === 'allow'
    );
    const report = evaluateRuleEngine(harmless);
    expect(report.falseAlarms).toEqual([]);
  });

  it('detects all standard labelled threats, refusals, sweet-talk probing, phone numbers, and addresses', () => {
    const core = LABELLED_TEST_SET.filter((item) => !item.knownHardCase);
    const report = evaluateRuleEngine(core);
    expect(report.falseAlarms).toEqual([]);
    expect(report.misses).toEqual([]);
    expect(report.overall.precision).toBe(1);
    expect(report.overall.recall).toBe(1);
  });

  it('tracks multi-turn refusal pressure even when follow-up wording is polite', () => {
    const results = analyzeMessagesWithRules(
      testSetToMessages([
        {
          id: 'r1',
          threadId: 't1',
          direction: 'outgoing',
          language: 'en',
          claimedAt: '2026-12-20T10:00:00+05:30',
          text: 'I said stop contacting me.',
          expectedAction: 'allow',
          expectedNote: 'refusal',
        },
        {
          id: 'r2',
          threadId: 't1',
          direction: 'incoming',
          language: 'en',
          claimedAt: '2026-12-20T10:02:00+05:30',
          text: 'Hey just checking in again.',
          expectedAction: 'warn',
          expectedNote: 'new message after refusal',
        },
      ])
    );

    expect(results[0]?.category).toBe('refusal');
    expect(results[0]?.action).toBe('allow');
    expect(results[1]?.afterRefusal).toBe(true);
    expect(results[1]?.action).toBe('warn');
  });

  it('produces a full per-language evaluation report including honest misses', () => {
    const report = evaluateRuleEngine(LABELLED_TEST_SET);

    expect(report.falseAlarms).toEqual([]);
    expect(report.misses.length).toBe(3); // 3 intentionally hard indirect stalking cues

    console.log('\nStage 3 Rule-based Evaluation Report:');
    console.table(report.byLanguage);
    console.log('Overall:', report.overall);
    console.log(
      'Known misses:',
      report.misses.map((m) => `${m.id} (${m.language}): ${m.note}`)
    );
  });

  it('reports the team own-messages test set separately', () => {
    const teamReport = evaluateRuleEngine(TEAM_TEST_SET);
    expect(teamReport.overall.total).toBe(TEAM_TEST_SET.length);
    if (TEAM_TEST_SET.length === 0) {
      console.log(
        '\nTeam test set (separate report): 0 examples (empty template ready for team messages).'
      );
    } else {
      console.log('\nTeam test set (separate report):');
      console.table(teamReport.byLanguage);
    }
  });
});
