import type { LanguageCode, Message } from '../types/domain';
import { maskForLog } from './privateDetails';
import {
  compareMessagesChronologically,
  type ProgressionStageNumber,
} from './progression';
import { analyzeMessagesWithRules } from './rules';
import type { TriageAction } from './types';

export type StageEvalLanguage =
  | 'en'
  | 'hi'
  | 'hinglish'
  | 'te'
  | 'te-roman'
  | 'mixed';

export const STAGE_EVAL_LANGUAGES: readonly StageEvalLanguage[] = Object.freeze(
  ['en', 'hi', 'hinglish', 'te', 'te-roman', 'mixed']
);

export const STAGE_EVAL_LANGUAGE_LABELS: Record<StageEvalLanguage, string> = {
  en: 'English',
  hi: 'Hindi',
  hinglish: 'Hinglish',
  te: 'Telugu',
  'te-roman': 'Romanized Telugu',
  mixed: 'Mixed/code-switched',
};

/** `null` represents no progression (`detection.progression === undefined`). */
export type StageEvalClass = null | ProgressionStageNumber;

export const STAGE_EVAL_CLASSES: readonly StageEvalClass[] = Object.freeze([
  null,
  1,
  2,
  3,
  4,
  5,
]);

export type StageEvalDatasetKind = 'synthetic_dev' | 'blind_reviewed';

export interface StageLabelledMessage {
  id: string;
  threadId: string;
  direction: 'incoming' | 'outgoing';
  language: StageEvalLanguage;
  claimedAt: string;
  importedAt?: string;
  text: string;
  expectedStage: StageEvalClass;
  expectedAction?: TriageAction;
  note: string;
}

export interface StageEvalDataset {
  datasetId: string;
  datasetKind: StageEvalDatasetKind;
  reviewerCount: number;
  items: readonly StageLabelledMessage[];
}

export interface PerStageMetrics {
  stage: StageEvalClass;
  label: string;
  support: number;
  predictedCount: number;
  tp: number;
  fp: number;
  fn: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
}

export interface StageEvalConfusionMatrix {
  /** Row index = expected class, column index = predicted class. */
  labels: readonly StageEvalClass[];
  counts: number[][];
}

export interface FalseEscalationDiagnostic {
  threadId: string;
  messageId: string;
  expectedStage: StageEvalClass;
  predictedStage: ProgressionStageNumber;
}

export interface FalseEscalationReport {
  harmlessThreadCount: number;
  falseEscalatedThreadCount: number;
  falseEscalatedThreadRate: number | null;
  falseEscalatedThreadIds: string[];
  events: FalseEscalationDiagnostic[];
}

export interface LanguageStageEvalSummary {
  language: StageEvalLanguage;
  languageLabel: string;
  total: number;
  correct: number;
  accuracy: number | null;
  perStage: PerStageMetrics[];
  confusionMatrix: StageEvalConfusionMatrix;
}

export interface StageEvalLatencyReport {
  /**
   * Honest label for how evaluation ran. This module calls
   * `analyzeMessagesWithRules()` directly on the current thread and does NOT
   * measure Web Worker `postMessage` IPC latency.
   */
  executionEnvironment: 'direct_sync_fallback';
  /** Per-message `inferenceMs` reported by `rules.ts` (excludes shadow progression). */
  ruleInferenceMs: {
    avgMs: number | null;
    maxMs: number | null;
  };
  /**
   * Wall-clock latency per thread covering thread ordering, rule evaluation,
   * and shadow progression evaluation combined.
   */
  endToEndThreadMs: {
    threadCount: number;
    totalMs: number | null;
    avgPerThreadMs: number | null;
    maxThreadMs: number | null;
  };
}

export interface StageEvalDiagnosticRef {
  messageId: string;
  threadId: string;
  language: StageEvalLanguage;
  expectedStage: StageEvalClass;
  predictedStage: StageEvalClass;
}

export interface StageEvalReport {
  datasetId: string;
  datasetKind: StageEvalDatasetKind;
  reviewerCount: number;
  total: number;
  correct: number;
  accuracy: number | null;
  perStage: PerStageMetrics[];
  confusionMatrix: StageEvalConfusionMatrix;
  falseEscalation: FalseEscalationReport;
  byLanguage: LanguageStageEvalSummary[];
  latency: StageEvalLatencyReport;
  /** Safe ID-and-label-only mismatch list (never includes raw text or PII). */
  mismatches: StageEvalDiagnosticRef[];
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function roundMs(value: number): number {
  return Math.max(0, Math.round(value * 1000) / 1000);
}

function safeRate(numerator: number, denominator: number): number | null {
  if (denominator <= 0) {
    return null;
  }
  return Math.round((numerator / denominator) * 1000) / 1000;
}

function computeF1(
  precision: number | null,
  recall: number | null
): number | null {
  if (precision === null || recall === null || precision + recall === 0) {
    return null;
  }
  return Math.round(((2 * precision * recall) / (precision + recall)) * 1000) / 1000;
}

function classIndex(stage: StageEvalClass): number {
  return stage === null ? 0 : stage;
}

function stageClassLabel(stage: StageEvalClass): string {
  return stage === null ? 'No progression' : `Stage ${stage}`;
}

function normalizePredictedStage(
  stageNumber: ProgressionStageNumber | undefined
): StageEvalClass {
  return stageNumber ?? null;
}

function createZeroMatrix(): number[][] {
  return Array.from({ length: STAGE_EVAL_CLASSES.length }, () =>
    Array<number>(STAGE_EVAL_CLASSES.length).fill(0)
  );
}

function toDomainLanguage(lang: StageEvalLanguage): LanguageCode {
  // Keep `te-roman` distinct in stage-evaluation summaries while conforming to
  // the existing domain `LanguageCode` union without modifying `src/types/domain.ts`.
  return lang === 'te-roman' ? 'mixed' : lang;
}

function toDomainMessage(item: StageLabelledMessage): Message {
  return {
    id: item.id,
    accountId:
      item.direction === 'outgoing' ? 'acc-eval-self' : `acc-${item.threadId}`,
    threadId: item.threadId,
    direction: item.direction,
    text: item.text,
    language: toDomainLanguage(item.language),
    claimedAt: item.claimedAt,
    importedAt: item.importedAt ?? item.claimedAt,
    mediaIds: [],
    replyToId: null,
    analysisStatus: 'not_analysed',
    triageAction: null,
    isSimulated: true,
  };
}

function buildMetricsFromMatrix(counts: number[][]): {
  total: number;
  correct: number;
  accuracy: number | null;
  perStage: PerStageMetrics[];
  confusionMatrix: StageEvalConfusionMatrix;
} {
  const nClasses = STAGE_EVAL_CLASSES.length;
  let total = 0;
  let correct = 0;

  for (let r = 0; r < nClasses; r++) {
    for (let c = 0; c < nClasses; c++) {
      const value = counts[r]![c]!;
      total += value;
      if (r === c) {
        correct += value;
      }
    }
  }

  const perStage: PerStageMetrics[] = STAGE_EVAL_CLASSES.map((stage, idx) => {
    const tp = counts[idx]![idx]!;
    let support = 0;
    let predictedCount = 0;
    for (let k = 0; k < nClasses; k++) {
      support += counts[idx]![k]!;
      predictedCount += counts[k]![idx]!;
    }
    const fn = support - tp;
    const fp = predictedCount - tp;
    const precision = safeRate(tp, tp + fp);
    const recall = safeRate(tp, tp + fn);
    const f1 = computeF1(precision, recall);

    return {
      stage,
      label: stageClassLabel(stage),
      support,
      predictedCount,
      tp,
      fp,
      fn,
      precision,
      recall,
      f1,
    };
  });

  return {
    total,
    correct,
    accuracy: safeRate(correct, total),
    perStage,
    confusionMatrix: {
      labels: STAGE_EVAL_CLASSES,
      counts,
    },
  };
}

export interface StageEvalOptions {
  /**
   * Optional override for testing/injecting a deterministic evaluator while
   * keeping production `analyzeMessagesWithRules` as the default.
   */
  analyzeThread?: typeof analyzeMessagesWithRules;
}

/**
 * Evaluates VYRA's existing five-stage shadow progression deterministically
 * without altering production detection or progression logic.
 */
export function evaluateProgressionStages(
  dataset: StageEvalDataset,
  options: StageEvalOptions = {}
): StageEvalReport {
  const analyzeFn = options.analyzeThread ?? analyzeMessagesWithRules;
  const overallCounts = createZeroMatrix();
  const langCounts = new Map<StageEvalLanguage, number[][]>();
  for (const lang of STAGE_EVAL_LANGUAGES) {
    langCounts.set(lang, createZeroMatrix());
  }

  // Group strictly by threadId so thread order and evaluation remain deterministic
  // regardless of the input array order.
  const threads = new Map<string, StageLabelledMessage[]>();
  for (const item of dataset.items) {
    const group = threads.get(item.threadId);
    if (group) {
      group.push(item);
    } else {
      threads.set(item.threadId, [item]);
    }
  }

  const sortedThreadIds = Array.from(threads.keys()).sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0
  );

  const ruleMsValues: number[] = [];
  const threadMsValues: number[] = [];
  const mismatches: StageEvalDiagnosticRef[] = [];
  const falseEscalatedThreadIdSet = new Set<string>();
  const falseEscalatedEvents: FalseEscalationDiagnostic[] = [];
  let harmlessThreadCount = 0;

  for (const threadId of sortedThreadIds) {
    const group = threads.get(threadId)!;
    const threadStart = nowMs();

    const domainMsgs = group
      .map(toDomainMessage)
      .sort(compareMessagesChronologically);
    const results = analyzeFn(domainMsgs);
    const threadElapsed = roundMs(nowMs() - threadStart);
    threadMsValues.push(threadElapsed);

    const resultsById = new Map(results.map((r) => [r.messageId, r]));
    const itemById = new Map(group.map((item) => [item.id, item]));

    const isHarmlessThread = group.every(
      (item) => item.expectedStage === null || item.expectedStage === 1
    );
    if (isHarmlessThread) {
      harmlessThreadCount += 1;
    }

    for (const msg of domainMsgs) {
      const item = itemById.get(msg.id);
      const res = resultsById.get(msg.id);
      if (!item || !res) {
        continue;
      }

      ruleMsValues.push(res.inferenceMs);

      const expected = item.expectedStage;
      const predicted = normalizePredictedStage(res.progression?.stageNumber);
      const rIdx = classIndex(expected);
      const cIdx = classIndex(predicted);

      overallCounts[rIdx]![cIdx]! += 1;
      langCounts.get(item.language)![rIdx]![cIdx]! += 1;

      if (expected !== predicted) {
        mismatches.push({
          messageId: item.id,
          threadId: item.threadId,
          language: item.language,
          expectedStage: expected,
          predictedStage: predicted,
        });
      }

      // Track ANY message in a harmless thread that reaches Stage 2+, even if
      // the final message in that thread later returns null or Stage 1.
      if (isHarmlessThread && predicted !== null && predicted >= 2) {
        falseEscalatedThreadIdSet.add(threadId);
        falseEscalatedEvents.push({
          threadId,
          messageId: item.id,
          expectedStage: expected,
          predictedStage: predicted,
        });
      }
    }
  }

  const overall = buildMetricsFromMatrix(overallCounts);
  const byLanguage: LanguageStageEvalSummary[] = STAGE_EVAL_LANGUAGES.map(
    (language) => {
      const summary = buildMetricsFromMatrix(langCounts.get(language)!);
      return {
        language,
        languageLabel: STAGE_EVAL_LANGUAGE_LABELS[language],
        ...summary,
      };
    }
  );

  const falseEscalatedThreadIds = Array.from(falseEscalatedThreadIdSet).sort(
    (a, b) => (a < b ? -1 : a > b ? 1 : 0)
  );
  const falseEscalatedThreadCount = falseEscalatedThreadIds.length;

  const totalRuleMs =
    ruleMsValues.length > 0
      ? ruleMsValues.reduce((sum, v) => sum + v, 0)
      : null;
  const totalThreadMs =
    threadMsValues.length > 0
      ? roundMs(threadMsValues.reduce((sum, v) => sum + v, 0))
      : null;

  return {
    datasetId: maskForLog(dataset.datasetId),
    datasetKind: dataset.datasetKind,
    reviewerCount: dataset.reviewerCount,
    ...overall,
    falseEscalation: {
      harmlessThreadCount,
      falseEscalatedThreadCount,
      falseEscalatedThreadRate: safeRate(
        falseEscalatedThreadCount,
        harmlessThreadCount
      ),
      falseEscalatedThreadIds,
      events: falseEscalatedEvents,
    },
    byLanguage,
    latency: {
      executionEnvironment: 'direct_sync_fallback',
      ruleInferenceMs: {
        avgMs:
          totalRuleMs !== null ? roundMs(totalRuleMs / ruleMsValues.length) : null,
        maxMs:
          ruleMsValues.length > 0 ? roundMs(Math.max(...ruleMsValues)) : null,
      },
      endToEndThreadMs: {
        threadCount: threadMsValues.length,
        totalMs: totalThreadMs,
        avgPerThreadMs:
          totalThreadMs !== null
            ? roundMs(totalThreadMs / threadMsValues.length)
            : null,
        maxThreadMs:
          threadMsValues.length > 0
            ? roundMs(Math.max(...threadMsValues))
            : null,
      },
    },
    mismatches,
  };
}

/**
 * Produces a privacy-safe, text-only summary containing only dataset IDs,
 * aggregate metrics, stage labels, language labels, and safe diagnostic IDs.
 */
export function formatSafeStageEvalSummary(report: StageEvalReport): string {
  const pct = (value: number | null) =>
    value === null ? 'n/a' : `${(value * 100).toFixed(1)}%`;
  const lines = [
    `Dataset: ${maskForLog(report.datasetId)} (${report.datasetKind}, reviewers=${report.reviewerCount}, n=${report.total})`,
    `Environment: ${report.latency.executionEnvironment}`,
    `Accuracy: ${pct(report.accuracy)} (${report.correct}/${report.total})`,
    `Harmless-thread false escalation: ${report.falseEscalation.falseEscalatedThreadCount}/${report.falseEscalation.harmlessThreadCount} (${pct(report.falseEscalation.falseEscalatedThreadRate)})`,
    `Rule inference latency: avg=${report.latency.ruleInferenceMs.avgMs ?? 'n/a'} ms, max=${report.latency.ruleInferenceMs.maxMs ?? 'n/a'} ms`,
    `End-to-end thread latency: threads=${report.latency.endToEndThreadMs.threadCount}, avg=${report.latency.endToEndThreadMs.avgPerThreadMs ?? 'n/a'} ms, max=${report.latency.endToEndThreadMs.maxThreadMs ?? 'n/a'} ms`,
  ];
  if (report.falseEscalation.falseEscalatedThreadIds.length > 0) {
    lines.push(
      `False-escalated thread IDs: ${report.falseEscalation.falseEscalatedThreadIds.map(maskForLog).join(', ')}`
    );
  }
  return maskForLog(lines.join('\n'));
}
