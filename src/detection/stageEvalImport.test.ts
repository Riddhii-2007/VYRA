import { describe, expect, it } from 'vitest';
import { evaluateProgressionStages } from './stageEval';
import { STAGE_EVAL_BLIND_SET } from './stageEvalDataset';
import {
  importBlindReviewBundle,
  type BlindReviewBundle,
} from './stageEvalImport';

function validBundle(): BlindReviewBundle {
  return {
    datasetId: 'blind-import-test-v1',
    conversations: [
      {
        messageId: 'bm-1',
        threadId: 'bt-1',
        direction: 'outgoing',
        language: 'en',
        claimedAt: '2027-01-01T10:00:00Z',
        text: 'Please stop messaging me.',
      },
      {
        messageId: 'bm-2',
        threadId: 'bt-1',
        direction: 'incoming',
        language: 'en',
        claimedAt: '2027-01-01T10:05:00Z',
        text: 'Just checking in again.',
      },
    ],
    reviewerAnnotations: [
      {
        messageId: 'bm-1',
        threadId: 'bt-1',
        reviewerId: 'rev-a',
        stage: null,
        confidence: 'high',
        explanation: 'User outgoing refusal is context, not harassment.',
      },
      {
        messageId: 'bm-1',
        threadId: 'bt-1',
        reviewerId: 'rev-b',
        stage: null,
        confidence: 'high',
        explanation: 'Outgoing refusal boundary statement.',
      },
      {
        messageId: 'bm-2',
        threadId: 'bt-1',
        reviewerId: 'rev-a',
        stage: 3,
        confidence: 'high',
        explanation: 'Contact continued after explicit refusal.',
      },
      {
        messageId: 'bm-2',
        threadId: 'bt-1',
        reviewerId: 'rev-b',
        stage: 2,
        confidence: 'medium',
        explanation: 'Borderline follow-up without explicit pressure wording.',
      },
    ],
    adjudicatedLabels: [
      {
        messageId: 'bm-1',
        threadId: 'bt-1',
        finalStage: null,
        disagreement: false,
        adjudicatorId: 'adj-1',
        adjudicationNote: 'Both reviewers agreed on null.',
      },
      {
        messageId: 'bm-2',
        threadId: 'bt-1',
        finalStage: 3,
        disagreement: true,
        adjudicatorId: 'adj-1',
        adjudicationNote: 'Post-refusal contact crosses into boundary testing.',
      },
    ],
  };
}

describe('M5-B — blind review import validator (synthetic unit fixtures only)', () => {
  it('keeps STAGE_EVAL_BLIND_SET empty until real human blind review completes', () => {
    expect(STAGE_EVAL_BLIND_SET.datasetKind).toBe('blind_reviewed');
    expect(STAGE_EVAL_BLIND_SET.reviewerCount).toBe(0);
    expect(STAGE_EVAL_BLIND_SET.items).toEqual([]);
  });

  it('imports a valid bundle, preserves original annotations and disagreements separately, and feeds M5-A evaluator', () => {
    const res = importBlindReviewBundle(validBundle());
    expect(res.ok).toBe(true);
    if (!res.ok) {
      return;
    }

    expect(res.dataset.datasetKind).toBe('blind_reviewed');
    expect(res.dataset.reviewerCount).toBe(2);
    expect(res.dataset.items).toHaveLength(2);
    // Reviewer metadata must NOT appear on StageLabelledMessage items.
    expect('reviewerId' in res.dataset.items[0]!).toBe(false);
    expect('explanation' in res.dataset.items[0]!).toBe(false);

    // Original reviewer labels remain preserved without silent overwriting.
    expect(res.reviewerAnnotationsArchive).toHaveLength(4);
    expect(res.disagreements).toEqual([
      {
        messageId: 'bm-2',
        threadId: 'bt-1',
        reviewerStages: { 'rev-a': 3, 'rev-b': 2 },
        finalStage: 3,
      },
    ]);

    const evalReport = evaluateProgressionStages(res.dataset);
    expect(evalReport.total).toBe(2);
    expect(evalReport.correct).toBe(2);
    expect(evalReport.accuracy).toBe(1);
  });

  it('rejects duplicate IDs, orphan references, fewer than 2 reviewers, mismatched disagreement flag, and never leaks raw text', () => {
    const base = validBundle();
    const broken: BlindReviewBundle = {
      datasetId: 'broken-v1',
      conversations: [
        { ...base.conversations[0]!, text: 'SECRET RAW TEXT 9876543210' },
        { ...base.conversations[0]! }, // duplicate messageId
        {
          messageId: 'bm-single',
          threadId: 'bt-2',
          direction: 'incoming',
          language: 'te-roman',
          claimedAt: '2027-01-01T11:00:00Z',
          text: 'PRIVATE 1234 5678 9012',
        },
      ],
      reviewerAnnotations: [
        base.reviewerAnnotations[0]!,
        { ...base.reviewerAnnotations[0]! }, // duplicate (messageId, reviewerId)
        {
          messageId: 'orphan-msg',
          threadId: 'bt-1',
          reviewerId: 'rev-a',
          stage: 2,
          confidence: 'low',
          explanation: 'Orphan reference.',
        },
      ],
      adjudicatedLabels: [
        { ...base.adjudicatedLabels[1]!, disagreement: false }, // mismatch with actual labels
      ],
    };

    const res = importBlindReviewBundle(broken);
    expect(res.ok).toBe(false);
    if (res.ok) {
      return;
    }
    const joined = res.errors.join('\n');
    expect(joined).toMatch(/duplicate messageId/i);
    expect(joined).toMatch(/duplicate entry for reviewer/i);
    expect(joined).toMatch(/unknown messageId/i);
    expect(joined).toMatch(/at least 2 independent reviewer/i);
    expect(joined).not.toContain('SECRET RAW TEXT');
    expect(joined).not.toContain('9876543210');
    expect(joined).not.toContain('1234 5678 9012');
  });
});
