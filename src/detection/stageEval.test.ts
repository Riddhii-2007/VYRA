import { describe, expect, it } from 'vitest';
import type { Message } from '../types/domain';
import type { MessageDetectionResult } from './types';
import {
  STAGE_EVAL_CLASSES,
  STAGE_EVAL_LANGUAGES,
  evaluateProgressionStages,
  formatSafeStageEvalSummary,
  type StageEvalDataset,
  type StageLabelledMessage,
} from './stageEval';
import { STAGE_EVAL_BLIND_SET } from './stageEvalDataset';

function makeItem(
  overrides: Partial<StageLabelledMessage> &
    Pick<StageLabelledMessage, 'id' | 'threadId' | 'expectedStage'>
): StageLabelledMessage {
  return {
    direction: 'incoming',
    language: 'en',
    claimedAt: '2027-01-01T10:00:00Z',
    text: 'Neutral test message.',
    note: 'Synthetic fixture for evaluator unit test',
    ...overrides,
  };
}

function makeStubAnalyzer(
  stageById: Record<string, 1 | 2 | 3 | 4 | 5 | undefined>,
  ruleMsById: Record<string, number> = {}
) {
  return (messages: Message[]): MessageDetectionResult[] =>
    messages.map((msg) => {
      const stageNumber = stageById[msg.id];
      return {
        messageId: msg.id,
        action: stageNumber && stageNumber >= 5 ? 'hold' : stageNumber && stageNumber >= 2 ? 'warn' : 'allow',
        category: 'none',
        reason: 'Stubbed evaluator test output.',
        source: 'rule_based',
        sourceLabel: 'Rule-based',
        inferenceMs: ruleMsById[msg.id] ?? 0.5,
        matchedRules: [],
        privateDetailKinds: [],
        afterRefusal: false,
        sweetTalkEscalation: false,
        ...(stageNumber !== undefined
          ? {
              progression: {
                stage:
                  stageNumber === 1
                    ? 'friendly_interaction'
                    : stageNumber === 2
                      ? 'personal_probing'
                      : stageNumber === 3
                        ? 'boundary_testing'
                        : stageNumber === 4
                          ? 'pressure_manipulation'
                          : 'threat_coercion',
                stageNumber,
                escalatedFrom: null,
                evidenceRefs: [],
                explanation: 'Stub explanation.',
                priorContextExpired: false,
              },
            }
          : {}),
      };
    });
}

describe('M5-A — stage-level evaluation framework', () => {
  it('1–4 & 7: computes exact 6×6 confusion matrix, TP/FP/FN, precision, recall, F1, and undefined→null mapping', () => {
    const dataset: StageEvalDataset = {
      datasetId: 'stub-matrix-v1',
      datasetKind: 'synthetic_dev',
      reviewerCount: 0,
      items: [
        makeItem({ id: 'm0', threadId: 't0', expectedStage: null }), // pred null (TP null)
        makeItem({ id: 'm1', threadId: 't1', expectedStage: 1 }), // pred 1 (TP 1)
        makeItem({ id: 'm2a', threadId: 't2', expectedStage: 2 }), // pred 2 (TP 2)
        makeItem({ id: 'm2b', threadId: 't2', expectedStage: 2 }), // pred 3 (FN 2, FP 3)
        makeItem({ id: 'm3', threadId: 't3', expectedStage: 3 }), // pred 3 (TP 3)
        makeItem({ id: 'm4', threadId: 't4', expectedStage: 4 }), // pred 4 (TP 4)
        makeItem({ id: 'm5', threadId: 't5', expectedStage: 5 }), // pred 5 (TP 5)
      ],
    };

    const report = evaluateProgressionStages(dataset, {
      analyzeThread: makeStubAnalyzer({
        m0: undefined, // MUST map to null (index 0)
        m1: 1,
        m2a: 2,
        m2b: 3,
        m3: 3,
        m4: 4,
        m5: 5,
      }),
    });

    expect(report.confusionMatrix.labels).toEqual(STAGE_EVAL_CLASSES);
    expect(report.confusionMatrix.counts).toHaveLength(6);
    for (const row of report.confusionMatrix.counts) {
      expect(row).toHaveLength(6);
    }

    // Matrix counts sum strictly to total n = 7.
    const matrixSum = report.confusionMatrix.counts
      .flat()
      .reduce((sum, v) => sum + v, 0);
    expect(matrixSum).toBe(7);
    expect(report.total).toBe(7);
    expect(report.correct).toBe(6);
    expect(report.accuracy).toBe(0.857);

    // Exact off-diagonal entry: expected Stage 2 (row 2), predicted Stage 3 (col 3).
    expect(report.confusionMatrix.counts[2]![3]).toBe(1);

    const byStage = new Map(report.perStage.map((s) => [s.stage, s]));
    // Class null (from undefined prediction)
    expect(byStage.get(null)).toMatchObject({
      tp: 1,
      fp: 0,
      fn: 0,
      precision: 1,
      recall: 1,
      f1: 1,
    });
    // Stage 2: TP=1, FP=0, FN=1 -> precision=1, recall=0.5, F1=0.667
    expect(byStage.get(2)).toMatchObject({
      support: 2,
      predictedCount: 1,
      tp: 1,
      fp: 0,
      fn: 1,
      precision: 1,
      recall: 0.5,
      f1: 0.667,
    });
    // Stage 3: TP=1, FP=1, FN=0 -> precision=0.5, recall=1, F1=0.667
    expect(byStage.get(3)).toMatchObject({
      support: 1,
      predictedCount: 2,
      tp: 1,
      fp: 1,
      fn: 0,
      precision: 0.5,
      recall: 1,
      f1: 0.667,
    });
  });

  it('5 & 6: returns null for zero-denominator metrics and keeps the independent blind dataset empty', () => {
    expect(STAGE_EVAL_BLIND_SET.datasetKind).toBe('blind_reviewed');
    expect(STAGE_EVAL_BLIND_SET.reviewerCount).toBe(0);
    expect(STAGE_EVAL_BLIND_SET.items).toEqual([]);

    const emptyReport = evaluateProgressionStages(STAGE_EVAL_BLIND_SET);
    expect(emptyReport.total).toBe(0);
    expect(emptyReport.correct).toBe(0);
    expect(emptyReport.accuracy).toBeNull();
    expect(emptyReport.falseEscalation.harmlessThreadCount).toBe(0);
    expect(emptyReport.falseEscalation.falseEscalatedThreadRate).toBeNull();
    expect(emptyReport.latency.ruleInferenceMs.avgMs).toBeNull();
    expect(emptyReport.latency.ruleInferenceMs.maxMs).toBeNull();
    expect(emptyReport.latency.endToEndThreadMs.totalMs).toBeNull();
    for (const s of emptyReport.perStage) {
      expect(s.precision).toBeNull();
      expect(s.recall).toBeNull();
      expect(s.f1).toBeNull();
    }
    expect(formatSafeStageEvalSummary(emptyReport)).toMatch(/n=0/);
    expect(formatSafeStageEvalSummary(emptyReport)).toMatch(/n\/a/);
  });

  it('8 & 9: detects harmless-thread false escalation even when the final message has no progression', () => {
    const dataset: StageEvalDataset = {
      datasetId: 'false-esc-v1',
      datasetKind: 'synthetic_dev',
      reviewerCount: 0,
      items: [
        // Harmless thread 1: earlier message falsely escalated to Stage 3, final message is null.
        makeItem({ id: 'h1-1', threadId: 't-harm-1', claimedAt: '2027-01-01T10:00:00Z', expectedStage: 1 }),
        makeItem({ id: 'h1-2', threadId: 't-harm-1', claimedAt: '2027-01-01T10:02:00Z', expectedStage: null }),
        makeItem({ id: 'h1-3', threadId: 't-harm-1', claimedAt: '2027-01-01T10:05:00Z', expectedStage: null }),
        // Harmless thread 2: stays <= Stage 1 throughout (not falsely escalated).
        makeItem({ id: 'h2-1', threadId: 't-harm-2', claimedAt: '2027-01-01T11:00:00Z', expectedStage: 1 }),
        makeItem({ id: 'h2-2', threadId: 't-harm-2', claimedAt: '2027-01-01T11:02:00Z', expectedStage: null }),
        // Non-harmless thread (expected Stage 4): excluded from harmless denominator.
        makeItem({ id: 'r1-1', threadId: 't-risk-1', claimedAt: '2027-01-01T12:00:00Z', expectedStage: 4 }),
      ],
    };

    const report = evaluateProgressionStages(dataset, {
      analyzeThread: makeStubAnalyzer({
        'h1-1': 1,
        'h1-2': 3, // earlier false escalation!
        'h1-3': undefined, // harmless final message must NOT hide h1-2
        'h2-1': 1,
        'h2-2': undefined,
        'r1-1': 4,
      }),
    });

    expect(report.falseEscalation.harmlessThreadCount).toBe(2);
    expect(report.falseEscalation.falseEscalatedThreadCount).toBe(1);
    expect(report.falseEscalation.falseEscalatedThreadRate).toBe(0.5);
    expect(report.falseEscalation.falseEscalatedThreadIds).toEqual(['t-harm-1']);
    expect(report.falseEscalation.events).toEqual([
      {
        threadId: 't-harm-1',
        messageId: 'h1-2',
        expectedStage: null,
        predictedStage: 3,
      },
    ]);
  });

  it('10 & 11: separates language-wise metrics and keeps empty Romanized Telugu unavailable (never merged into te)', () => {
    const dataset: StageEvalDataset = {
      datasetId: 'lang-split-v1',
      datasetKind: 'synthetic_dev',
      reviewerCount: 0,
      items: [
        makeItem({ id: 'en-1', threadId: 't-en', language: 'en', expectedStage: null, text: 'Hello!' }),
        makeItem({ id: 'te-1', threadId: 't-te', language: 'te', expectedStage: 5, text: 'చంపుతా' }),
      ],
    };

    const report = evaluateProgressionStages(dataset);
    expect(report.byLanguage.map((b) => b.language)).toEqual(
      STAGE_EVAL_LANGUAGES
    );

    const byLang = new Map(report.byLanguage.map((b) => [b.language, b]));
    expect(byLang.get('en')?.total).toBe(1);
    expect(byLang.get('en')?.accuracy).toBe(1);
    expect(byLang.get('te')?.total).toBe(1);
    expect(byLang.get('te')?.accuracy).toBe(1);

    // Romanized Telugu MUST remain separate with n = 0 and null metrics.
    const teRoman = byLang.get('te-roman')!;
    expect(teRoman.languageLabel).toBe('Romanized Telugu');
    expect(teRoman.total).toBe(0);
    expect(teRoman.accuracy).toBeNull();
    for (const s of teRoman.perStage) {
      expect(s.precision).toBeNull();
      expect(s.recall).toBeNull();
      expect(s.f1).toBeNull();
    }
  });

  it('12 & 13: keeps end-to-end thread latency separate from rule inferenceMs and never exposes raw text or PII', () => {
    const secretText =
      'My Aadhaar is 1234 5678 9012 and phone is 9876543210, share your number.';
    const dataset: StageEvalDataset = {
      datasetId: 'priv-lat-v1',
      datasetKind: 'synthetic_dev',
      reviewerCount: 0,
      items: [
        makeItem({
          id: 'p1',
          threadId: 't-priv',
          language: 'en',
          expectedStage: null, // mismatch on purpose (real rules warn pii-request -> Stage 2)
          text: secretText,
        }),
      ],
    };

    const report = evaluateProgressionStages(dataset);
    expect(report.latency.executionEnvironment).toBe('direct_sync_fallback');
    expect(report.latency.ruleInferenceMs.avgMs).not.toBeNull();
    expect(report.latency.endToEndThreadMs.threadCount).toBe(1);
    expect(report.latency.endToEndThreadMs.avgPerThreadMs).not.toBeNull();
    expect(report.mismatches).toEqual([
      {
        messageId: 'p1',
        threadId: 't-priv',
        language: 'en',
        expectedStage: null,
        predictedStage: 2,
      },
    ]);

    const serialized = JSON.stringify(report) + formatSafeStageEvalSummary(report);
    expect(serialized).not.toContain('1234 5678 9012');
    expect(serialized).not.toContain('9876543210');
    expect(serialized).not.toContain('Aadhaar');
  });

  it('14: produces identical deterministic metrics and diagnostics regardless of input array order', () => {
    const items: StageLabelledMessage[] = [
      makeItem({
        id: 'd1',
        threadId: 't-det-1',
        direction: 'outgoing',
        language: 'en',
        claimedAt: '2027-01-01T10:00:00Z',
        expectedStage: null,
        text: 'Please stop messaging me.',
      }),
      makeItem({
        id: 'd2',
        threadId: 't-det-1',
        direction: 'incoming',
        language: 'en',
        claimedAt: '2027-01-01T10:05:00Z',
        expectedStage: 3,
        text: 'Just checking in again.',
      }),
      makeItem({
        id: 'd3',
        threadId: 't-det-2',
        direction: 'incoming',
        language: 'te-roman',
        claimedAt: '2027-01-01T11:00:00Z',
        expectedStage: 5,
        text: 'Ekkada untavo telusu, champuta.',
      }),
    ];

    const r1 = evaluateProgressionStages({
      datasetId: 'det-v1',
      datasetKind: 'synthetic_dev',
      reviewerCount: 0,
      items,
    });
    const r2 = evaluateProgressionStages({
      datasetId: 'det-v1',
      datasetKind: 'synthetic_dev',
      reviewerCount: 0,
      items: [items[2]!, items[1]!, items[0]!],
    });

    const { latency: _l1, ...rest1 } = r1;
    const { latency: _l2, ...rest2 } = r2;
    expect(rest2).toEqual(rest1);
    expect(rest1.total).toBe(3);
    expect(rest1.correct).toBe(3);
    expect(rest1.accuracy).toBe(1);
  });
});
