import { maskForLog } from './privateDetails';
import {
  STAGE_EVAL_CLASSES,
  STAGE_EVAL_LANGUAGES,
  type StageEvalClass,
  type StageEvalDataset,
  type StageEvalLanguage,
  type StageLabelledMessage,
} from './stageEval';

export type ReviewConfidence = 'high' | 'medium' | 'low';

export type ReviewSeverity = 'none' | 'low' | 'medium' | 'high';

export type ReviewStatus = 'pending' | 'submitted' | 'adjudicated';

export const HUMAN_EVAL_CATEGORIES = Object.freeze([
  'sweet_talk_grooming',
  'personal_info_probing',
  'subtle_surveillance',
  'indirect_veiled_threats',
  'sexual_harassment_coercion',
  'secrecy_isolation_pressure',
  'discomfort_refusal',
  'repeated_contact_after_refusal',
  'escalating_pressure_intimidation',
  'benign_lookalike',
  'none',
  'uncertain',
] as const);

export type HumanEvalCategory = (typeof HUMAN_EVAL_CATEGORIES)[number];

export interface BlindReviewMessage {
  messageId: string;
  threadId: string;
  direction: 'incoming' | 'outgoing';
  language: StageEvalLanguage;
  claimedAt: string;
  importedAt?: string;
  /** Neutral observable setting only (never a benign/threat hint). */
  context?: string;
  text: string;
}

export interface BlindReviewAnnotation {
  messageId: string;
  threadId: string;
  reviewerId: string;
  stage: StageEvalClass;
  confidence: ReviewConfidence;
  explanation: string;
  humanCategory?: HumanEvalCategory;
  severity?: ReviewSeverity;
  genuinelyConcerning?: boolean;
  reviewStatus?: ReviewStatus;
}

export interface BlindReviewAdjudication {
  messageId: string;
  threadId: string;
  finalStage: StageEvalClass;
  disagreement: boolean;
  adjudicatorId: string;
  adjudicationNote: string;
  finalHumanCategory?: HumanEvalCategory;
  finalSeverity?: ReviewSeverity;
  finalGenuinelyConcerning?: boolean;
}

export interface BlindReviewBundle {
  datasetId: string;
  conversations: readonly BlindReviewMessage[];
  reviewerAnnotations: readonly BlindReviewAnnotation[];
  adjudicatedLabels: readonly BlindReviewAdjudication[];
}

export interface BlindReviewDisagreement {
  messageId: string;
  threadId: string;
  reviewerStages: Record<string, StageEvalClass>;
  finalStage: StageEvalClass;
}

export type BlindReviewImportResult =
  | {
      ok: true;
      dataset: StageEvalDataset;
      /** Separate archive preserving every original reviewer label untouched. */
      reviewerAnnotationsArchive: BlindReviewAnnotation[];
      /** Separate archive preserving final adjudicated decisions and notes. */
      adjudicatedLabelsArchive: BlindReviewAdjudication[];
      disagreements: BlindReviewDisagreement[];
    }
  | {
      ok: false;
      errors: string[];
    };

const VALID_STAGES = new Set<unknown>(STAGE_EVAL_CLASSES);
const VALID_LANGUAGES = new Set<unknown>(STAGE_EVAL_LANGUAGES);
const VALID_DIRECTIONS = new Set<unknown>(['incoming', 'outgoing']);
const VALID_CONFIDENCES = new Set<unknown>(['high', 'medium', 'low']);
const VALID_SEVERITIES = new Set<unknown>(['none', 'low', 'medium', 'high']);
const VALID_REVIEW_STATUSES = new Set<unknown>([
  'pending',
  'submitted',
  'adjudicated',
]);
const VALID_HUMAN_CATEGORIES = new Set<unknown>(HUMAN_EVAL_CATEGORIES);

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidStage(value: unknown): value is StageEvalClass {
  return VALID_STAGES.has(value);
}

function safeId(value: string): string {
  return maskForLog(value.trim());
}

/**
 * Validates a blind-reviewed multi-turn bundle and produces an M5-A
 * `StageEvalDataset` while keeping original reviewer labels and adjudication
 * metadata strictly separate from conversation content.
 *
 * Never echoes raw message text or PII inside validation errors.
 */
export function importBlindReviewBundle(
  bundle: BlindReviewBundle
): BlindReviewImportResult {
  const errors: string[] = [];

  if (!isNonEmptyString(bundle.datasetId)) {
    errors.push('Missing required non-empty datasetId.');
  }

  // 1. Validate conversation messages (unique IDs, required fields, allowed enums).
  const messageById = new Map<string, BlindReviewMessage>();
  for (let i = 0; i < bundle.conversations.length; i++) {
    const msg = bundle.conversations[i]!;
    if (!isNonEmptyString(msg.messageId)) {
      errors.push(`conversations[${i}]: missing messageId.`);
      continue;
    }
    if (messageById.has(msg.messageId)) {
      errors.push(
        `conversations[${i}]: duplicate messageId "${safeId(msg.messageId)}".`
      );
      continue;
    }
    if (!isNonEmptyString(msg.threadId)) {
      errors.push(`message "${safeId(msg.messageId)}": missing threadId.`);
    }
    if (!VALID_DIRECTIONS.has(msg.direction)) {
      errors.push(`message "${safeId(msg.messageId)}": invalid direction.`);
    }
    if (!VALID_LANGUAGES.has(msg.language)) {
      errors.push(`message "${safeId(msg.messageId)}": invalid language.`);
    }
    if (!isNonEmptyString(msg.claimedAt) || Number.isNaN(Date.parse(msg.claimedAt))) {
      errors.push(`message "${safeId(msg.messageId)}": invalid claimedAt.`);
    }
    if (
      msg.importedAt !== undefined &&
      (!isNonEmptyString(msg.importedAt) || Number.isNaN(Date.parse(msg.importedAt)))
    ) {
      errors.push(`message "${safeId(msg.messageId)}": invalid importedAt.`);
    }
    if (!isNonEmptyString(msg.text)) {
      errors.push(`message "${safeId(msg.messageId)}": missing text.`);
    }
    messageById.set(msg.messageId, msg);
  }

  // 2. Validate independent reviewer annotations (no duplicates, no orphans, >=2 reviewers).
  const annotationsByMessage = new Map<string, BlindReviewAnnotation[]>();
  const seenMsgReviewer = new Set<string>();
  const allReviewerIds = new Set<string>();

  for (let i = 0; i < bundle.reviewerAnnotations.length; i++) {
    const ann = bundle.reviewerAnnotations[i]!;
    if (!isNonEmptyString(ann.messageId)) {
      errors.push(`reviewerAnnotations[${i}]: missing messageId.`);
      continue;
    }
    const targetMsg = messageById.get(ann.messageId);
    if (!targetMsg) {
      errors.push(
        `reviewerAnnotations[${i}]: unknown messageId "${safeId(ann.messageId)}".`
      );
      continue;
    }
    if (ann.threadId !== targetMsg.threadId) {
      errors.push(
        `annotation for "${safeId(ann.messageId)}": threadId mismatch.`
      );
    }
    if (!isNonEmptyString(ann.reviewerId)) {
      errors.push(
        `annotation for "${safeId(ann.messageId)}": missing reviewerId.`
      );
      continue;
    }
    const pairKey = `${ann.messageId}::${ann.reviewerId}`;
    if (seenMsgReviewer.has(pairKey)) {
      errors.push(
        `annotation for "${safeId(ann.messageId)}": duplicate entry for reviewer "${safeId(ann.reviewerId)}".`
      );
      continue;
    }
    seenMsgReviewer.add(pairKey);

    if (!isValidStage(ann.stage)) {
      errors.push(
        `annotation for "${safeId(ann.messageId)}" (${safeId(ann.reviewerId)}): invalid stage.`
      );
    }
    if (!VALID_CONFIDENCES.has(ann.confidence)) {
      errors.push(
        `annotation for "${safeId(ann.messageId)}" (${safeId(ann.reviewerId)}): invalid confidence.`
      );
    }
    if (!isNonEmptyString(ann.explanation)) {
      errors.push(
        `annotation for "${safeId(ann.messageId)}" (${safeId(ann.reviewerId)}): missing explanation.`
      );
    }
    if (
      ann.humanCategory !== undefined &&
      !VALID_HUMAN_CATEGORIES.has(ann.humanCategory)
    ) {
      errors.push(
        `annotation for "${safeId(ann.messageId)}" (${safeId(ann.reviewerId)}): invalid humanCategory.`
      );
    }
    if (ann.severity !== undefined && !VALID_SEVERITIES.has(ann.severity)) {
      errors.push(
        `annotation for "${safeId(ann.messageId)}" (${safeId(ann.reviewerId)}): invalid severity.`
      );
    }
    if (
      ann.genuinelyConcerning !== undefined &&
      typeof ann.genuinelyConcerning !== 'boolean'
    ) {
      errors.push(
        `annotation for "${safeId(ann.messageId)}" (${safeId(ann.reviewerId)}): genuinelyConcerning must be boolean.`
      );
    }
    if (
      ann.reviewStatus !== undefined &&
      !VALID_REVIEW_STATUSES.has(ann.reviewStatus)
    ) {
      errors.push(
        `annotation for "${safeId(ann.messageId)}" (${safeId(ann.reviewerId)}): invalid reviewStatus.`
      );
    }
    if (ann.reviewStatus === 'pending') {
      errors.push(
        `annotation for "${safeId(ann.messageId)}" (${safeId(ann.reviewerId)}): reviewStatus is still pending.`
      );
    }

    allReviewerIds.add(ann.reviewerId);
    const list = annotationsByMessage.get(ann.messageId);
    if (list) {
      list.push(ann);
    } else {
      annotationsByMessage.set(ann.messageId, [ann]);
    }
  }

  for (const [messageId] of messageById) {
    const anns = annotationsByMessage.get(messageId) ?? [];
    if (anns.length < 2) {
      errors.push(
        `message "${safeId(messageId)}": requires at least 2 independent reviewer annotations (found ${anns.length}).`
      );
    }
  }

  // 3. Validate adjudicated labels (unique per message, no orphans, matches disagreement reality).
  const adjudicationByMessage = new Map<string, BlindReviewAdjudication>();
  for (let i = 0; i < bundle.adjudicatedLabels.length; i++) {
    const adj = bundle.adjudicatedLabels[i]!;
    if (!isNonEmptyString(adj.messageId)) {
      errors.push(`adjudicatedLabels[${i}]: missing messageId.`);
      continue;
    }
    const targetMsg = messageById.get(adj.messageId);
    if (!targetMsg) {
      errors.push(
        `adjudicatedLabels[${i}]: unknown messageId "${safeId(adj.messageId)}".`
      );
      continue;
    }
    if (adjudicationByMessage.has(adj.messageId)) {
      errors.push(
        `adjudicatedLabels[${i}]: duplicate adjudication for "${safeId(adj.messageId)}".`
      );
      continue;
    }
    if (adj.threadId !== targetMsg.threadId) {
      errors.push(
        `adjudication for "${safeId(adj.messageId)}": threadId mismatch.`
      );
    }
    if (!isValidStage(adj.finalStage)) {
      errors.push(
        `adjudication for "${safeId(adj.messageId)}": invalid finalStage.`
      );
    }
    if (!isNonEmptyString(adj.adjudicatorId)) {
      errors.push(
        `adjudication for "${safeId(adj.messageId)}": missing adjudicatorId.`
      );
    }
    if (typeof adj.disagreement !== 'boolean') {
      errors.push(
        `adjudication for "${safeId(adj.messageId)}": disagreement must be boolean.`
      );
    }
    if (!isNonEmptyString(adj.adjudicationNote)) {
      errors.push(
        `adjudication for "${safeId(adj.messageId)}": missing adjudicationNote.`
      );
    }
    if (
      adj.finalHumanCategory !== undefined &&
      !VALID_HUMAN_CATEGORIES.has(adj.finalHumanCategory)
    ) {
      errors.push(
        `adjudication for "${safeId(adj.messageId)}": invalid finalHumanCategory.`
      );
    }
    if (
      adj.finalSeverity !== undefined &&
      !VALID_SEVERITIES.has(adj.finalSeverity)
    ) {
      errors.push(
        `adjudication for "${safeId(adj.messageId)}": invalid finalSeverity.`
      );
    }
    if (
      adj.finalGenuinelyConcerning !== undefined &&
      typeof adj.finalGenuinelyConcerning !== 'boolean'
    ) {
      errors.push(
        `adjudication for "${safeId(adj.messageId)}": finalGenuinelyConcerning must be boolean.`
      );
    }
    adjudicationByMessage.set(adj.messageId, adj);
  }

  const disagreements: BlindReviewDisagreement[] = [];
  for (const [messageId, msg] of messageById) {
    const adj = adjudicationByMessage.get(messageId);
    if (!adj) {
      errors.push(`message "${safeId(messageId)}": missing adjudication entry.`);
      continue;
    }
    const anns = annotationsByMessage.get(messageId) ?? [];
    const distinctStages = new Set(anns.map((a) => a.stage));
    const hasActualDisagreement = distinctStages.size > 1;
    if (typeof adj.disagreement === 'boolean' && adj.disagreement !== hasActualDisagreement) {
      errors.push(
        `adjudication for "${safeId(messageId)}": disagreement flag (${adj.disagreement}) does not match reviewer labels (${hasActualDisagreement}).`
      );
    }
    if (hasActualDisagreement) {
      const reviewerStages: Record<string, StageEvalClass> = {};
      for (const ann of anns) {
        reviewerStages[ann.reviewerId] = ann.stage;
      }
      disagreements.push({
        messageId,
        threadId: msg.threadId,
        reviewerStages,
        finalStage: adj.finalStage,
      });
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  // Keep reviewer metadata strictly separate from M5-A `StageLabelledMessage` items.
  const items: StageLabelledMessage[] = bundle.conversations.map((msg) => {
    const adj = adjudicationByMessage.get(msg.messageId)!;
    return {
      id: msg.messageId,
      threadId: msg.threadId,
      direction: msg.direction,
      language: msg.language,
      claimedAt: msg.claimedAt,
      ...(msg.importedAt !== undefined ? { importedAt: msg.importedAt } : {}),
      text: msg.text,
      expectedStage: adj.finalStage,
      note: adj.disagreement
        ? 'Adjudicated blind-review label (reviewers disagreed).'
        : 'Adjudicated blind-review label (reviewer consensus).',
    };
  });

  return {
    ok: true,
    dataset: {
      datasetId: bundle.datasetId.trim(),
      datasetKind: 'blind_reviewed',
      reviewerCount: allReviewerIds.size,
      items,
    },
    reviewerAnnotationsArchive: bundle.reviewerAnnotations.map((a) => ({ ...a })),
    adjudicatedLabelsArchive: bundle.adjudicatedLabels.map((a) => ({ ...a })),
    disagreements,
  };
}
