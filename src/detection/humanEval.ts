import type { LanguageCode, Message } from '../types/domain';
import { maskForLog } from './privateDetails';
import { compareMessagesChronologically } from './progression';
import { analyzeMessagesWithRules } from './rules';
import {
  STAGE_EVAL_LANGUAGES,
  STAGE_EVAL_LANGUAGE_LABELS,
  evaluateProgressionStages,
  type StageEvalLanguage,
  type StageEvalReport,
} from './stageEval';
import {
  HUMAN_EVAL_CATEGORIES,
  importBlindReviewBundle,
  type BlindReviewAnnotation,
  type BlindReviewBundle,
  type HumanEvalCategory,
} from './stageEvalImport';

export type HumanEvalStatus = 'pending_human_review' | 'completed';

export interface BinaryEvalMetrics {
  support: number;
  concerningCount: number;
  benignCount: number;
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
  falsePositiveRate: number | null;
  falseNegativeRate: number | null;
}

export interface LanguageHumanEvalSummary extends BinaryEvalMetrics {
  language: StageEvalLanguage;
  languageLabel: string;
}

export interface CategoryHumanEvalSummary extends BinaryEvalMetrics {
  category: HumanEvalCategory;
}

export interface ReviewerDisagreementSummary {
  totalMessagesReviewed: number;
  multiReviewerMessageCount: number;
  stageDisagreementCount: number;
  categoryDisagreementCount: number;
  concerningDisagreementCount: number;
  /** Proportion of multi-reviewer messages where all reviewers gave the same stage (null if none). */
  exactStageAgreementRate: number | null;
  /** Unweighted Cohen's kappa across 2-reviewer pairs on stage labels (null if unavailable). */
  cohensKappaStage: number | null;
  /** Unweighted Cohen's kappa across 2-reviewer pairs on genuinelyConcerning (null if unavailable). */
  cohensKappaConcerning: number | null;
  stageDisagreementIds: string[];
  categoryDisagreementIds: string[];
  concerningDisagreementIds: string[];
}

export interface HumanEvalReport {
  datasetId: string;
  status: HumanEvalStatus;
  reviewerCount: number;
  totalMessages: number;
  totalThreads: number;
  pendingReasons: string[];
  binary: BinaryEvalMetrics;
  byLanguage: LanguageHumanEvalSummary[];
  byCategory: CategoryHumanEvalSummary[];
  stageReport: StageEvalReport | null;
  disagreements: ReviewerDisagreementSummary;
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
  return (
    Math.round(((2 * precision * recall) / (precision + recall)) * 1000) / 1000
  );
}

function finalizeBinaryMetrics(counts: {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
}): BinaryEvalMetrics {
  const precision = safeRate(counts.tp, counts.tp + counts.fp);
  const recall = safeRate(counts.tp, counts.tp + counts.fn);
  return {
    support: counts.tp + counts.fp + counts.fn + counts.tn,
    concerningCount: counts.tp + counts.fn,
    benignCount: counts.fp + counts.tn,
    ...counts,
    precision,
    recall,
    f1: computeF1(precision, recall),
    falsePositiveRate: safeRate(counts.fp, counts.fp + counts.tn),
    falseNegativeRate: safeRate(counts.fn, counts.fn + counts.tp),
  };
}

function emptyBinaryCounts() {
  return { tp: 0, fp: 0, fn: 0, tn: 0 };
}

function toDomainLanguage(lang: StageEvalLanguage): LanguageCode {
  return lang === 'te-roman' ? 'mixed' : lang;
}

function computeCohensKappa(
  pairs: ReadonlyArray<[string, string]>
): number | null {
  const n = pairs.length;
  if (n === 0) {
    return null;
  }
  let agree = 0;
  const countsA = new Map<string, number>();
  const countsB = new Map<string, number>();
  const labels = new Set<string>();

  for (const [a, b] of pairs) {
    if (a === b) {
      agree += 1;
    }
    countsA.set(a, (countsA.get(a) ?? 0) + 1);
    countsB.set(b, (countsB.get(b) ?? 0) + 1);
    labels.add(a);
    labels.add(b);
  }

  const po = agree / n;
  let pe = 0;
  for (const label of labels) {
    pe += ((countsA.get(label) ?? 0) / n) * ((countsB.get(label) ?? 0) / n);
  }
  if (pe >= 1) {
    // Perfect constant agreement across a single class has undefined chance-corrected kappa.
    return null;
  }
  return Math.round(((po - pe) / (1 - pe)) * 1000) / 1000;
}

function summarizeDisagreements(
  annotations: readonly BlindReviewAnnotation[]
): ReviewerDisagreementSummary {
  const byMsg = new Map<string, BlindReviewAnnotation[]>();
  for (const ann of annotations) {
    const list = byMsg.get(ann.messageId);
    if (list) {
      list.push(ann);
    } else {
      byMsg.set(ann.messageId, [ann]);
    }
  }

  const stageIds: string[] = [];
  const categoryIds: string[] = [];
  const concerningIds: string[] = [];
  const stagePairs: Array<[string, string]> = [];
  const concernPairs: Array<[string, string]> = [];
  let multiReviewerMessageCount = 0;
  let exactStageMatches = 0;

  for (const [messageId, list] of byMsg) {
    if (list.length < 2) {
      continue;
    }
    multiReviewerMessageCount += 1;
    const uniqueStages = new Set(list.map((a) => a.stage));
    if (uniqueStages.size > 1) {
      stageIds.push(messageId);
    } else {
      exactStageMatches += 1;
    }
    const sortedPair = [...list].sort((a, b) =>
      a.reviewerId < b.reviewerId ? -1 : a.reviewerId > b.reviewerId ? 1 : 0
    );
    stagePairs.push([String(sortedPair[0]!.stage), String(sortedPair[1]!.stage)]);

    const categories = list
      .map((a) => a.humanCategory)
      .filter((c): c is HumanEvalCategory => c !== undefined);
    if (categories.length >= 2 && new Set(categories).size > 1) {
      categoryIds.push(messageId);
    }
    const concerns = sortedPair
      .map((a) => a.genuinelyConcerning)
      .filter((c): c is boolean => typeof c === 'boolean');
    if (concerns.length >= 2) {
      concernPairs.push([String(concerns[0]!), String(concerns[1]!)]);
      if (new Set(concerns).size > 1) {
        concerningIds.push(messageId);
      }
    }
  }

  const sortIds = (ids: string[]) =>
    ids.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  return {
    totalMessagesReviewed: byMsg.size,
    multiReviewerMessageCount,
    stageDisagreementCount: stageIds.length,
    categoryDisagreementCount: categoryIds.length,
    concerningDisagreementCount: concerningIds.length,
    exactStageAgreementRate: safeRate(exactStageMatches, multiReviewerMessageCount),
    cohensKappaStage: computeCohensKappa(stagePairs),
    cohensKappaConcerning: computeCohensKappa(concernPairs),
    stageDisagreementIds: sortIds(stageIds),
    categoryDisagreementIds: sortIds(categoryIds),
    concerningDisagreementIds: sortIds(concerningIds),
  };
}

function buildPendingReport(
  bundle: BlindReviewBundle,
  pendingReasons: string[]
): HumanEvalReport {
  const threadCount = new Set(bundle.conversations.map((m) => m.threadId)).size;
  const reviewerCount = new Set(
    bundle.reviewerAnnotations
      .map((a) => a.reviewerId.trim())
      .filter((id) => id.length > 0)
  ).size;

  return {
    datasetId: maskForLog(bundle.datasetId || 'unnamed'),
    status: 'pending_human_review',
    reviewerCount,
    totalMessages: bundle.conversations.length,
    totalThreads: threadCount,
    pendingReasons: pendingReasons.map(maskForLog),
    binary: finalizeBinaryMetrics(emptyBinaryCounts()),
    byLanguage: STAGE_EVAL_LANGUAGES.map((language) => ({
      language,
      languageLabel: STAGE_EVAL_LANGUAGE_LABELS[language],
      ...finalizeBinaryMetrics(emptyBinaryCounts()),
    })),
    byCategory: HUMAN_EVAL_CATEGORIES.map((category) => ({
      category,
      ...finalizeBinaryMetrics(emptyBinaryCounts()),
    })),
    stageReport: null,
    disagreements: summarizeDisagreements(bundle.reviewerAnnotations),
  };
}

/**
 * Evaluates a completed, independently reviewed blind-evaluation bundle
 * against VYRA's existing rule & progression engines without altering rules.
 *
 * Empty, incomplete, or un-adjudicated bundles are ALWAYS reported as
 * `status: 'pending_human_review'` with `null` rates — never as zero errors
 * or 100% accuracy.
 */
export function evaluateHumanBlindReview(
  bundle: BlindReviewBundle
): HumanEvalReport {
  if (bundle.conversations.length === 0) {
    return buildPendingReport(bundle, [
      'No evaluation conversations are present yet.',
    ]);
  }
  if (bundle.reviewerAnnotations.length === 0) {
    return buildPendingReport(bundle, [
      'Human blind review is pending: zero reviewer annotations submitted.',
    ]);
  }
  if (bundle.adjudicatedLabels.length === 0) {
    return buildPendingReport(bundle, [
      'Human adjudication is pending: zero adjudicated labels submitted.',
    ]);
  }

  const imported = importBlindReviewBundle(bundle);
  if (!imported.ok) {
    return buildPendingReport(bundle, imported.errors);
  }

  const stageReport = evaluateProgressionStages(imported.dataset);
  const adjById = new Map(
    imported.adjudicatedLabelsArchive.map((a) => [a.messageId, a])
  );

  // Group and sort chronologically per thread so multi-turn rules run identically to production.
  const threads = new Map<string, Message[]>();
  const metaById = new Map(bundle.conversations.map((m) => [m.messageId, m]));
  for (const msg of bundle.conversations) {
    const domainMsg: Message = {
      id: msg.messageId,
      accountId:
        msg.direction === 'outgoing' ? 'acc-eval-self' : `acc-${msg.threadId}`,
      threadId: msg.threadId,
      direction: msg.direction,
      text: msg.text,
      language: toDomainLanguage(msg.language),
      claimedAt: msg.claimedAt,
      importedAt: msg.importedAt ?? msg.claimedAt,
      mediaIds: [],
      replyToId: null,
      analysisStatus: 'not_analysed',
      triageAction: null,
      isSimulated: true,
    };
    const group = threads.get(msg.threadId);
    if (group) {
      group.push(domainMsg);
    } else {
      threads.set(msg.threadId, [domainMsg]);
    }
  }

  const overall = emptyBinaryCounts();
  const langCounts = new Map(
    STAGE_EVAL_LANGUAGES.map((lang) => [lang, emptyBinaryCounts()])
  );
  const catCounts = new Map(
    HUMAN_EVAL_CATEGORIES.map((cat) => [cat, emptyBinaryCounts()])
  );
  let missingBinaryCount = 0;

  for (const [, group] of threads) {
    const sorted = [...group].sort(compareMessagesChronologically);
    const results = analyzeMessagesWithRules(sorted);
    for (const res of results) {
      const meta = metaById.get(res.messageId);
      const adj = adjById.get(res.messageId);
      if (!meta || !adj) {
        continue;
      }
      if (typeof adj.finalGenuinelyConcerning !== 'boolean') {
        missingBinaryCount += 1;
        continue;
      }
      const expectedFlagged = adj.finalGenuinelyConcerning;
      const predictedFlagged = res.action === 'warn' || res.action === 'hold';
      const bucketKey: 'tp' | 'fp' | 'fn' | 'tn' = expectedFlagged
        ? predictedFlagged
          ? 'tp'
          : 'fn'
        : predictedFlagged
          ? 'fp'
          : 'tn';

      overall[bucketKey] += 1;
      langCounts.get(meta.language)![bucketKey] += 1;
      const category = adj.finalHumanCategory ?? 'uncertain';
      catCounts.get(category)![bucketKey] += 1;
    }
  }

  const pendingReasons: string[] = [];
  if (missingBinaryCount > 0) {
    pendingReasons.push(
      `${missingBinaryCount} adjudicated message(s) are missing finalGenuinelyConcerning; binary metrics exclude them.`
    );
  }

  return {
    datasetId: maskForLog(imported.dataset.datasetId),
    status: missingBinaryCount === 0 ? 'completed' : 'pending_human_review',
    reviewerCount: imported.dataset.reviewerCount,
    totalMessages: imported.dataset.items.length,
    totalThreads: threads.size,
    pendingReasons,
    binary: finalizeBinaryMetrics(overall),
    byLanguage: STAGE_EVAL_LANGUAGES.map((language) => ({
      language,
      languageLabel: STAGE_EVAL_LANGUAGE_LABELS[language],
      ...finalizeBinaryMetrics(langCounts.get(language)!),
    })),
    byCategory: HUMAN_EVAL_CATEGORIES.map((category) => ({
      category,
      ...finalizeBinaryMetrics(catCounts.get(category)!),
    })),
    stageReport,
    disagreements: summarizeDisagreements(imported.reviewerAnnotationsArchive),
  };
}

/** Privacy-safe plain-text summary (never contains raw message text or PII). */
export function formatSafeHumanEvalSummary(report: HumanEvalReport): string {
  const pct = (value: number | null) =>
    value === null ? 'n/a' : `${(value * 100).toFixed(1)}%`;
  const lines = [
    `Dataset: ${maskForLog(report.datasetId)} (status=${report.status}, reviewers=${report.reviewerCount}, threads=${report.totalThreads}, messages=${report.totalMessages})`,
    `Binary concerning vs benign: precision=${pct(report.binary.precision)}, recall=${pct(report.binary.recall)}, f1=${pct(report.binary.f1)}, fpr=${pct(report.binary.falsePositiveRate)}, fnr=${pct(report.binary.falseNegativeRate)}`,
    `Disagreements: stage=${report.disagreements.stageDisagreementCount}, category=${report.disagreements.categoryDisagreementCount}, concerning=${report.disagreements.concerningDisagreementCount}`,
    `Agreement: exactStage=${pct(report.disagreements.exactStageAgreementRate)}, kappaStage=${report.disagreements.cohensKappaStage ?? 'n/a'}, kappaConcerning=${report.disagreements.cohensKappaConcerning ?? 'n/a'}`,
  ];
  if (report.pendingReasons.length > 0) {
    lines.push(`Pending reasons: ${report.pendingReasons.join(' | ')}`);
  }
  return maskForLog(lines.join('\n'));
}
