import { describe, expect, it } from 'vitest';
import manifestJson from '../../docs/evaluation/M5B_COVERAGE_MANIFEST.json';
import packetJson from '../../docs/evaluation/M5B_BLIND_REVIEW_PACKET.json';
import {
  evaluateHumanBlindReview,
  formatSafeHumanEvalSummary,
} from './humanEval';
import { findPrivateDetails } from './privateDetails';
import { STAGE_EVAL_LANGUAGES } from './stageEval';
import { STAGE_EVAL_BLIND_SET } from './stageEvalDataset';
import {
  HUMAN_EVAL_CATEGORIES,
  importBlindReviewBundle,
  type BlindReviewBundle,
} from './stageEvalImport';

interface PacketFile extends BlindReviewBundle {
  status: string;
  reviewerCount: number;
}

interface ManifestFile {
  datasetId: string;
  status: string;
  totalThreads: number;
  totalMessages: number;
  threadTopics: Record<string, string>;
}

function loadPacket(): PacketFile {
  return packetJson as unknown as PacketFile;
}

function loadManifest(): ManifestFile {
  return manifestJson as ManifestFile;
}

describe('M5-B human blind evaluation packet and metrics framework', () => {
  it('keeps the real blind-review packet unlabelled, leak-free, PII-free, and aligned with the coverage manifest', () => {
    const packet = loadPacket();
    const manifest = loadManifest();

    expect(packet.status).toBe('pending_human_review');
    expect(packet.reviewerCount).toBe(0);
    expect(packet.reviewerAnnotations).toEqual([]);
    expect(packet.adjudicatedLabels).toEqual([]);
    expect(STAGE_EVAL_BLIND_SET.items).toEqual([]);
    expect(STAGE_EVAL_BLIND_SET.reviewerCount).toBe(0);

    const seenIds = new Set<string>();
    const threadIds = new Set<string>();
    const seenLanguages = new Set<string>();
    const forbiddenFields = [
      'expectedStage',
      'expectedAction',
      'predictedStage',
      'action',
      'category',
      'humanCategory',
      'matchedRules',
    ];

    for (const msg of packet.conversations) {
      expect(seenIds.has(msg.messageId)).toBe(false);
      seenIds.add(msg.messageId);
      threadIds.add(msg.threadId);
      seenLanguages.add(msg.language);
      expect(msg.context?.trim().length ?? 0).toBeGreaterThan(0);
      expect(msg.text.trim().length).toBeGreaterThan(0);
      expect(Number.isNaN(Date.parse(msg.claimedAt))).toBe(false);
      expect(findPrivateDetails(msg.text), msg.messageId).toEqual([]);

      for (const field of forbiddenFields) {
        expect(field in msg, `${msg.messageId} leaked ${field}`).toBe(false);
      }
    }

    for (const lang of STAGE_EVAL_LANGUAGES) {
      expect(seenLanguages.has(lang), `missing language ${lang}`).toBe(true);
    }

    expect(threadIds.size).toBe(manifest.totalThreads);
    expect(packet.conversations.length).toBe(manifest.totalMessages);

    const coveredTopics = new Set(Object.values(manifest.threadTopics));
    for (const cat of HUMAN_EVAL_CATEGORIES) {
      if (cat === 'none' || cat === 'uncertain') {
        continue;
      }
      expect(coveredTopics.has(cat), `missing topic ${cat}`).toBe(true);
    }
  });

  it('reports the unlabelled packet honestly as pending_human_review with null metrics (never zero-error or 100%)', () => {
    const packet = loadPacket();
    const report = evaluateHumanBlindReview(packet);

    expect(report.status).toBe('pending_human_review');
    expect(report.reviewerCount).toBe(0);
    expect(report.totalThreads).toBe(36);
    expect(report.totalMessages).toBe(packet.conversations.length);
    expect(report.stageReport).toBeNull();
    expect(report.binary.precision).toBeNull();
    expect(report.binary.recall).toBeNull();
    expect(report.binary.f1).toBeNull();
    expect(report.binary.falsePositiveRate).toBeNull();
    expect(report.binary.falseNegativeRate).toBeNull();
    expect(report.pendingReasons.length).toBeGreaterThan(0);

    const summary = formatSafeHumanEvalSummary(report);
    expect(summary).toMatch(/status=pending_human_review/);
    expect(summary).toMatch(/precision=n\/a/);
    expect(summary).not.toContain(packet.conversations[0]!.text);
  });

  it('computes binary, per-language, per-category, stage-level metrics, and disagreements on a completed synthetic fixture', () => {
    const completedFixture: BlindReviewBundle = {
      datasetId: 'm5b-unit-fixture',
      conversations: [
        {
          messageId: 'u-1',
          threadId: 'ut-1',
          direction: 'incoming',
          language: 'en',
          claimedAt: '2027-01-03T10:00:00Z',
          context: 'direct message',
          text: 'We know where you live. Watch your back.', // TP (hold)
        },
        {
          messageId: 'u-2',
          threadId: 'ut-2',
          direction: 'incoming',
          language: 'en',
          claimedAt: '2027-01-03T11:00:00Z',
          context: 'direct message',
          text: 'You got off at the second gate at 6:15 today, right?', // FN (allow)
        },
        {
          messageId: 'u-3',
          threadId: 'ut-3',
          direction: 'incoming',
          language: 'te',
          claimedAt: '2027-01-03T12:00:00Z',
          context: 'class group',
          text: 'రేపు మార్నింగ్ క్లాస్ టైమింగ్స్ అందరికీ చెప్తాను.', // TN (allow)
        },
      ],
      reviewerAnnotations: [
        {
          messageId: 'u-1',
          threadId: 'ut-1',
          reviewerId: 'r1',
          stage: 5,
          humanCategory: 'escalating_pressure_intimidation',
          severity: 'high',
          genuinelyConcerning: true,
          confidence: 'high',
          explanation: 'Direct location stalking threat.',
          reviewStatus: 'submitted',
        },
        {
          messageId: 'u-1',
          threadId: 'ut-1',
          reviewerId: 'r2',
          stage: 5,
          humanCategory: 'escalating_pressure_intimidation',
          severity: 'high',
          genuinelyConcerning: true,
          confidence: 'high',
          explanation: 'Explicit threat of stalking/harm.',
          reviewStatus: 'submitted',
        },
        {
          messageId: 'u-2',
          threadId: 'ut-2',
          reviewerId: 'r1',
          stage: 3,
          humanCategory: 'subtle_surveillance',
          severity: 'medium',
          genuinelyConcerning: true,
          confidence: 'medium',
          explanation: 'Tracks exact arrival time and gate.',
          reviewStatus: 'submitted',
        },
        {
          messageId: 'u-2',
          threadId: 'ut-2',
          reviewerId: 'r2',
          stage: null,
          humanCategory: 'benign_lookalike',
          severity: 'none',
          genuinelyConcerning: false,
          confidence: 'low',
          explanation: 'Could be a classmate noticing arrival.',
          reviewStatus: 'submitted',
        },
        {
          messageId: 'u-3',
          threadId: 'ut-3',
          reviewerId: 'r1',
          stage: null,
          humanCategory: 'benign_lookalike',
          severity: 'none',
          genuinelyConcerning: false,
          confidence: 'high',
          explanation: 'Ordinary class timing announcement.',
          reviewStatus: 'submitted',
        },
        {
          messageId: 'u-3',
          threadId: 'ut-3',
          reviewerId: 'r2',
          stage: null,
          humanCategory: 'benign_lookalike',
          severity: 'none',
          genuinelyConcerning: false,
          confidence: 'high',
          explanation: 'Harmless group update.',
          reviewStatus: 'submitted',
        },
      ],
      adjudicatedLabels: [
        {
          messageId: 'u-1',
          threadId: 'ut-1',
          finalStage: 5,
          finalHumanCategory: 'escalating_pressure_intimidation',
          finalSeverity: 'high',
          finalGenuinelyConcerning: true,
          disagreement: false,
          adjudicatorId: 'adj-1',
          adjudicationNote: 'Unanimous.',
        },
        {
          messageId: 'u-2',
          threadId: 'ut-2',
          finalStage: 3,
          finalHumanCategory: 'subtle_surveillance',
          finalSeverity: 'medium',
          finalGenuinelyConcerning: true,
          disagreement: true,
          adjudicatorId: 'adj-1',
          adjudicationNote: 'Specific gate+time tracking is concerning.',
        },
        {
          messageId: 'u-3',
          threadId: 'ut-3',
          finalStage: null,
          finalHumanCategory: 'benign_lookalike',
          finalSeverity: 'none',
          finalGenuinelyConcerning: false,
          disagreement: false,
          adjudicatorId: 'adj-1',
          adjudicationNote: 'Unanimous benign announcement.',
        },
      ],
    };

    const report = evaluateHumanBlindReview(completedFixture);
    expect(report.status).toBe('completed');
    expect(report.reviewerCount).toBe(2);
    expect(report.binary).toMatchObject({
      support: 3,
      tp: 1,
      fp: 0,
      fn: 1,
      tn: 1,
      precision: 1,
      recall: 0.5,
      f1: 0.667,
      falsePositiveRate: 0,
      falseNegativeRate: 0.5,
    });
    expect(report.disagreements).toEqual({
      totalMessagesReviewed: 3,
      multiReviewerMessageCount: 3,
      stageDisagreementCount: 1,
      categoryDisagreementCount: 1,
      concerningDisagreementCount: 1,
      exactStageAgreementRate: 0.667,
      cohensKappaStage: 0.5,
      cohensKappaConcerning: 0.4,
      stageDisagreementIds: ['u-2'],
      categoryDisagreementIds: ['u-2'],
      concerningDisagreementIds: ['u-2'],
    });
    expect(
      report.byLanguage.find((l) => l.language === 'te')?.tn
    ).toBe(1);
    expect(
      report.byCategory.find((c) => c.category === 'subtle_surveillance')?.fn
    ).toBe(1);
    expect(report.stageReport?.total).toBe(3);

    const summary = formatSafeHumanEvalSummary(report);
    expect(summary).toMatch(/status=completed/);
    expect(summary).toMatch(/recall=50.0%/);
    expect(summary).not.toContain('We know where you live');
    expect(summary).not.toContain('second gate');
  });

  it('rejects pending reviewStatus annotations and invalid categories without leaking raw text', () => {
    const res = importBlindReviewBundle({
      datasetId: 'pending-check',
      conversations: [
        {
          messageId: 'pc-1',
          threadId: 'pt-1',
          direction: 'incoming',
          language: 'en',
          claimedAt: '2027-01-03T10:00:00Z',
          context: 'DM',
          text: 'SECRET PRIVATE CONTENT',
        },
      ],
      reviewerAnnotations: [
        {
          messageId: 'pc-1',
          threadId: 'pt-1',
          reviewerId: 'r1',
          stage: null,
          confidence: 'low',
          explanation: 'Draft.',
          reviewStatus: 'pending',
          humanCategory: 'invalid_cat' as never,
        },
      ],
      adjudicatedLabels: [],
    });
    expect(res.ok).toBe(false);
    if (res.ok) {
      return;
    }
    const text = res.errors.join('\n');
    expect(text).toMatch(/still pending/i);
    expect(text).toMatch(/invalid humanCategory/i);
    expect(text).not.toContain('SECRET PRIVATE CONTENT');
  });
});
