import {
  BENIGN_CELEBRATION_CONTEXT,
  BENIGN_DEADLINE_CONTEXT,
  ISOLATION_CUE,
  PRIVATE_ROOM_CUE,
  SECRECY_CUE,
} from './progression';

/**
 * On-device ML signal contracts and safety metadata for VYRA P-B.
 *
 * IMPORTANT HONESTY NOTICE:
 * No ONNX/Transformers.js harassment classifier is currently bundled or
 * auto-downloaded in VYRA. `Xenova/multilingual-e5-small` (INT8) was evaluated
 * only in an isolated Phase 3B synthetic benchmark (n = 30, 3 birthday FPs,
 * real browser WASM latency/RAM unmeasured, M5-B human review pending).
 * `MoritzLaurer/mDeBERTa-v3-base-mnli-xnli` was rejected (FPR = 1.000).
 */

export type OnDeviceAiStatus =
  | 'disabled'
  | 'not_downloaded'
  | 'loading'
  | 'ready'
  | 'error'
  | 'unavailable';

export type AiSignalVerdict =
  | 'possible_signal'
  | 'no_sign'
  | 'inconclusive'
  | 'unavailable';

export type AiRuntimeKind = 'wasm' | 'webgpu' | 'none';

export type AiConceptKind =
  | 'possible_surveillance'
  | 'possible_indirect_threat'
  | 'possible_grooming_coercion'
  | 'possible_pii_probing'
  | 'possible_pressure'
  | 'none';

export type RuleAiDisagreement =
  | 'aligned'
  | 'ai_additional_lead'
  | 'ai_missed_rule_warning'
  | 'inconclusive'
  | 'unavailable'
  | 'no_signal';

export const AI_SCORE_NON_CALIBRATED_NOTE =
  'Model similarity or logit scores are uncalibrated signals, not probabilities. They do not establish intent or prove harassment.';

export interface AiModelCandidateInfo {
  modelId: string;
  revision: string;
  license: string;
  downloadSizeMb: number;
  status: 'benchmarked_pilot_candidate' | 'rejected_high_fpr';
  benchmarkNote: string;
  verifiedLanguages: readonly string[];
  unverifiedLanguages: readonly string[];
}

export const AI_CANDIDATE_REGISTRY: readonly AiModelCandidateInfo[] =
  Object.freeze([
    {
      modelId: 'Xenova/multilingual-e5-small',
      revision: '761b726dd34fb83930e26aab4e9ac3899aa1fa78',
      license: 'MIT (upstream intfloat/multilingual-e5-small)',
      downloadSizeMb: 135.14,
      status: 'benchmarked_pilot_candidate',
      benchmarkNote:
        'Phase 3B isolated synthetic benchmark (n=30): F1=0.930, 3 birthday-surprise FPs (FPR=0.300), narrow margin band [-0.005, +0.013]. Not deployed yet; requires M5-B human review and Chromium WASM measurement.',
      verifiedLanguages: ['en'],
      unverifiedLanguages: ['hi', 'hinglish', 'te', 'te-roman', 'mixed'],
    },
    {
      modelId: 'MoritzLaurer/mDeBERTa-v3-base-mnli-xnli',
      revision: '8adb042d524ecd5c26d3e3ba0e3fbcf7e2d0864c',
      license: 'MIT',
      downloadSizeMb: 355.01,
      status: 'rejected_high_fpr',
      benchmarkNote:
        'Rejected after Phase 3B benchmark: FPR=1.000 on benign look-alikes across all 5 languages, 48–100 ms/msg, +480 MB Node RSS.',
      verifiedLanguages: ['en', 'hi'],
      unverifiedLanguages: ['hinglish', 'te', 'te-roman', 'mixed'],
    },
  ]);

/**
 * Structured output for an optional on-device AI assessment.
 * Intentionally excludes raw message text and unmasked PII.
 */
export interface AiSignalFinding {
  status: AiSignalVerdict;
  source: 'on_device_ml';
  modelId: string | null;
  modelVersion: string | null;
  concept: AiConceptKind;
  /** Human-readable explanation of what was detected (never claims proof/intent). */
  explanation: string;
  /** Non-PII signal labels that contributed to this assessment. */
  contributingSignals: string[];
  /** Raw uncalibrated score (e.g. cosine margin), NEVER a calibrated probability. */
  rawScore: number | null;
  scoreNote: string;
  /** Explicit uncertainty or limitation message when status is inconclusive/unavailable. */
  uncertaintyNote: string | null;
  inferenceMs: number;
  runtime: AiRuntimeKind;
}

export interface RuleAiCooperation {
  source: 'rule_based' | 'rule_and_on_device_ml';
  disagreement: RuleAiDisagreement;
  /** True when the rule engine action stayed authoritative without reduction. */
  ruleActionPreserved: true;
  /** True when an AI finding duplicated an already-triggered rule category. */
  deduplicated: boolean;
  summary: string;
  uncertaintyNote: string | null;
}

export const E5_MODEL_CONFIG = Object.freeze({
  modelId: 'Xenova/multilingual-e5-small',
  revision: '761b726dd34fb83930e26aab4e9ac3899aa1fa78',
  cacheVersion: 'vyra-e5-small-int8-v1',
  dtype: 'q8' as const,
  approxDownloadMb: 135.14,
  license: 'MIT (upstream intfloat/multilingual-e5-small)',
  /** Narrow overlap band measured in Phase 3B synthetic benchmark (n = 30). */
  inconclusiveLowMargin: -0.005,
  inconclusiveHighMargin: 0.013,
});

export interface AiWorkerRequest {
  requestId: number;
  kind: 'status' | 'load' | 'score';
  messages?: Array<{ id: string; text: string }>;
  preferWebGpu?: boolean;
}

export type AiWorkerResponse =
  | {
      requestId: number;
      kind: 'progress';
      ok: true;
      file: string;
      progress: number;
      status: string;
    }
  | {
      requestId: number;
      kind: 'load';
      ok: true;
      status: OnDeviceAiStatus;
      modelId: string;
      modelVersion: string;
      runtime: AiRuntimeKind;
      loadMs: number;
    }
  | {
      requestId: number;
      kind: 'status';
      ok: true;
      status: OnDeviceAiStatus;
      modelId: string | null;
      runtime: AiRuntimeKind;
    }
  | {
      requestId: number;
      kind: 'score';
      ok: true;
      findings: Record<string, AiSignalFinding>;
      totalMs: number;
    }
  | {
      requestId: number;
      ok: false;
      status: OnDeviceAiStatus;
      error: string;
    };

export interface OnDeviceAiProvider {
  getStatus(): OnDeviceAiStatus;
  scoreMessage(messageId: string, normalizedText: string): Promise<AiSignalFinding>;
  dispose(): void;
}

export function createUnavailableAiFinding(
  reason = 'No on-device ML model is installed or enabled. Rule-based detection remains active offline.'
): AiSignalFinding {
  return {
    status: 'unavailable',
    source: 'on_device_ml',
    modelId: null,
    modelVersion: null,
    concept: 'none',
    explanation: reason,
    contributingSignals: [],
    rawScore: null,
    scoreNote: AI_SCORE_NON_CALIBRATED_NOTE,
    uncertaintyNote:
      'On-device ML assessment is unavailable; rule-based findings remain authoritative.',
    inferenceMs: 0,
    runtime: 'none',
  };
}

/**
 * Honest default provider used when no on-device ML model has been approved,
 * downloaded, and cached locally. Never fabricates model predictions.
 */
export function createUnavailableAiProvider(): OnDeviceAiProvider {
  return {
    getStatus: () => 'not_downloaded',
    scoreMessage: async () => createUnavailableAiFinding(),
    dispose: () => {},
  };
}

/**
 * Mitigates known benign-context false positives observed in Phase 3B
 * (e.g. birthday-surprise secrecy producing high E5 cosine margin) without
 * ever suppressing genuine isolation, private-room, or rule-confirmed risk.
 */
export function applyBenignContextToAiSignal(
  normalizedText: string,
  finding: AiSignalFinding,
  hasHighRiskRuleHit: boolean
): AiSignalFinding {
  if (finding.status !== 'possible_signal') {
    return finding;
  }

  const hasHardRiskCue =
    hasHighRiskRuleHit ||
    ISOLATION_CUE.test(normalizedText) ||
    PRIVATE_ROOM_CUE.test(normalizedText);

  if (hasHardRiskCue) {
    return finding;
  }

  const isBenignCelebration =
    BENIGN_CELEBRATION_CONTEXT.test(normalizedText) &&
    (finding.concept === 'possible_grooming_coercion' ||
      finding.concept === 'possible_pressure' ||
      SECRECY_CUE.test(normalizedText));

  const isBenignDeadline =
    BENIGN_DEADLINE_CONTEXT.test(normalizedText) &&
    finding.concept === 'possible_pressure';

  if (isBenignCelebration || isBenignDeadline) {
    return {
      ...finding,
      status: 'inconclusive',
      contributingSignals: Array.from(
        new Set([
          ...finding.contributingSignals,
          isBenignCelebration
            ? 'benign_celebration_context'
            : 'benign_deadline_context',
        ])
      ),
      uncertaintyNote: isBenignCelebration
        ? 'Downgraded to inconclusive because harmless celebration context was present without isolation, private-room, or rule-confirmed risk cues.'
        : 'Downgraded to inconclusive because ordinary schedule/deadline context was present without high-risk cues.',
    };
  }

  return finding;
}
