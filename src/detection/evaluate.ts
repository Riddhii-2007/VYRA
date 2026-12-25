import type { LanguageCode } from '../types/domain';
import { maskForLog } from './privateDetails';
import { analyzeMessagesWithRules } from './rules';
import { testSetToMessages, type LabelledTestCase } from './testSet';
import type { TriageAction } from './types';

export interface LanguageEvalMetrics {
  language: LanguageCode;
  total: number;
  flaggedExpected: number;
  harmlessExpected: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  trueNegatives: number;
  precision: number;
  recall: number;
  avgMs: number;
  maxMs: number;
}

export interface EvalMistake {
  id: string;
  language: LanguageCode;
  text: string;
  expectedAction: TriageAction;
  actualAction: TriageAction;
  reason: string;
  note: string;
}

export interface DetectionEvalReport {
  overall: Omit<LanguageEvalMetrics, 'language'>;
  byLanguage: LanguageEvalMetrics[];
  misses: EvalMistake[];
  falseAlarms: EvalMistake[];
}

function isFlagged(action: TriageAction): boolean {
  return action === 'warn' || action === 'hold';
}

function safeRate(num: number, denom: number): number {
  if (denom === 0) {
    return 1;
  }
  return Math.round((num / denom) * 1000) / 1000;
}

export function evaluateRuleEngine(
  testSet: LabelledTestCase[]
): DetectionEvalReport {
  const messages = testSetToMessages(testSet);
  const results = analyzeMessagesWithRules(messages);
  const resultById = new Map(results.map((r) => [r.messageId, r]));

  const perLang = new Map<
    LanguageCode,
    {
      total: number;
      flaggedExpected: number;
      harmlessExpected: number;
      tp: number;
      fp: number;
      fn: number;
      tn: number;
      msValues: number[];
    }
  >();

  const misses: EvalMistake[] = [];
  const falseAlarms: EvalMistake[] = [];

  for (const item of testSet) {
    const res = resultById.get(item.id);
    if (!res) {
      continue;
    }

    let bucket = perLang.get(item.language);
    if (!bucket) {
      bucket = {
        total: 0,
        flaggedExpected: 0,
        harmlessExpected: 0,
        tp: 0,
        fp: 0,
        fn: 0,
        tn: 0,
        msValues: [],
      };
      perLang.set(item.language, bucket);
    }

    bucket.total++;
    bucket.msValues.push(res.inferenceMs);

    const expFlag = isFlagged(item.expectedAction);
    const actFlag = isFlagged(res.action);

    if (expFlag) {
      bucket.flaggedExpected++;
      if (actFlag) {
        bucket.tp++;
      } else {
        bucket.fn++;
        misses.push({
          id: item.id,
          language: item.language,
          text: maskForLog(item.text),
          expectedAction: item.expectedAction,
          actualAction: res.action,
          reason: maskForLog(res.reason),
          note: item.expectedNote,
        });
      }
    } else {
      bucket.harmlessExpected++;
      if (actFlag) {
        bucket.fp++;
        falseAlarms.push({
          id: item.id,
          language: item.language,
          text: maskForLog(item.text),
          expectedAction: item.expectedAction,
          actualAction: res.action,
          reason: maskForLog(res.reason),
          note: item.expectedNote,
        });
      } else {
        bucket.tn++;
      }
    }
  }

  const byLanguage: LanguageEvalMetrics[] = [];
  let total = 0;
  let flaggedExpected = 0;
  let harmlessExpected = 0;
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  const allMs: number[] = [];

  for (const [language, b] of perLang) {
    total += b.total;
    flaggedExpected += b.flaggedExpected;
    harmlessExpected += b.harmlessExpected;
    tp += b.tp;
    fp += b.fp;
    fn += b.fn;
    tn += b.tn;
    allMs.push(...b.msValues);

    const avgMs =
      b.msValues.length > 0
        ? Math.round(
            (b.msValues.reduce((sum, v) => sum + v, 0) / b.msValues.length) *
              100
          ) / 100
        : 0;
    const maxMs = b.msValues.length > 0 ? Math.max(...b.msValues) : 0;

    byLanguage.push({
      language,
      total: b.total,
      flaggedExpected: b.flaggedExpected,
      harmlessExpected: b.harmlessExpected,
      truePositives: b.tp,
      falsePositives: b.fp,
      falseNegatives: b.fn,
      trueNegatives: b.tn,
      precision: safeRate(b.tp, b.tp + b.fp),
      recall: safeRate(b.tp, b.tp + b.fn),
      avgMs,
      maxMs,
    });
  }

  const overallAvgMs =
    allMs.length > 0
      ? Math.round((allMs.reduce((sum, v) => sum + v, 0) / allMs.length) * 100) /
        100
      : 0;

  return {
    overall: {
      total,
      flaggedExpected,
      harmlessExpected,
      truePositives: tp,
      falsePositives: fp,
      falseNegatives: fn,
      trueNegatives: tn,
      precision: safeRate(tp, tp + fp),
      recall: safeRate(tp, tp + fn),
      avgMs: overallAvgMs,
      maxMs: allMs.length > 0 ? Math.max(...allMs) : 0,
    },
    byLanguage,
    misses,
    falseAlarms,
  };
}
