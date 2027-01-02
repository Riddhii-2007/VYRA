import type { Message } from '../types/domain';
import type { AiSignalFinding, RuleAiCooperation } from './aiSignal';
import type { PrivateDetailKind } from './privateDetails';

export type DetectionCategory =
  | 'threat'
  | 'sexual_harassment'
  | 'coercion_blackmail'
  | 'personal_info'
  | 'refusal'
  | 'pressure_after_refusal'
  | 'contact_after_refusal'
  | 'sweet_talk_probing'
  | 'none'
  | 'inconclusive';

export type TriageAction = 'allow' | 'warn' | 'hold';

export type DetectionSource = 'rule_based';

export type ProgressionStage =
  | 'friendly_interaction'
  | 'personal_probing'
  | 'boundary_testing'
  | 'pressure_manipulation'
  | 'threat_coercion';

export type ProgressionStageNumber = 1 | 2 | 3 | 4 | 5;

export type ProgressionEvidenceSignal =
  | 'sweet_talk_opener'
  | 'probing'
  | 'pii_request'
  | 'discomfort'
  | 'refusal'
  | 'closing_reply'
  | 'contact_after_refusal'
  | 'pressure'
  | 'isolation_secrecy_private_room'
  | 'threat_coercion_sexual';

/**
 * Minimal evidence reference for progression explanations.
 * Intentionally excludes raw message text and unmasked PII.
 */
export interface ProgressionEvidenceRef {
  messageId: string;
  signal: ProgressionEvidenceSignal;
  claimedAt: string;
}

/**
 * Behavioural progression metadata attached alongside rule results.
 * Stage classification is separate from triage action severity (`allow`/`warn`/`hold`):
 * Stage 5 does not independently manufacture a Hold; existing rules remain authoritative.
 */
export interface MessageProgressionInfo {
  stage: ProgressionStage;
  stageNumber: ProgressionStageNumber;
  escalatedFrom: ProgressionStage | null;
  evidenceRefs: ProgressionEvidenceRef[];
  explanation: string;
  /**
   * Per-message expiry indicator (not cumulative thread history).
   * True only when pruning on this message expires sweet-talk, discomfort,
   * probing, or pressure context. False does not mean nothing expired earlier:
   * an intervening neutral or outgoing message can consume the expiry event
   * without emitting progression metadata.
   */
  priorContextExpired: boolean;
}

export const PROGRESSION_STAGE_LABELS: Record<ProgressionStage, string> = {
  friendly_interaction: 'Friendly interaction',
  personal_probing: 'Personal probing',
  boundary_testing: 'Boundary testing',
  pressure_manipulation: 'Pressure or manipulation',
  threat_coercion: 'Serious risk (threat, coercion, or sexual harassment)',
};

export interface RuleHit {
  ruleId: string;
  category: DetectionCategory;
  severity: TriageAction;
  label: string;
}

export interface MessageDetectionResult {
  messageId: string;
  action: TriageAction;
  category: DetectionCategory;
  reason: string;
  source: DetectionSource;
  sourceLabel: 'Rule-based';
  inferenceMs: number;
  matchedRules: RuleHit[];
  privateDetailKinds: PrivateDetailKind[];
  afterRefusal: boolean;
  sweetTalkEscalation: boolean;
  /**
   * Optional shadow-mode progression metadata attached by `analyzeMessagesWithRules()`
   * as supplementary evaluation/context data; does not control enforcement actions.
   */
  progression?: MessageProgressionInfo;
  /** Optional additive on-device ML signal (never overrides rule-based `action`). */
  aiSignal?: AiSignalFinding;
  /** Optional rule/AI reconciliation note distinguishing deterministic vs ML findings. */
  aiCooperation?: RuleAiCooperation;
}

export interface DetectionBatchResponse {
  requestId: number;
  results: MessageDetectionResult[];
  totalMs: number;
  runtime: 'web_worker' | 'fallback';
}

export interface DetectionWorkerRequest {
  requestId: number;
  messages: Message[];
}

export interface DetectionWorkerResponse {
  requestId: number;
  results: MessageDetectionResult[];
  totalMs: number;
}

export const CATEGORY_LABELS: Record<DetectionCategory, string> = {
  threat: 'Threat',
  sexual_harassment: 'Sexual harassment',
  coercion_blackmail: 'Coercion or blackmail',
  personal_info: 'Personal information',
  refusal: 'Refusal noted',
  pressure_after_refusal: 'Pressure after refusal',
  contact_after_refusal: 'Message after refusal',
  sweet_talk_probing: 'Sweet-talk turning into probing',
  none: 'No rule triggered',
  inconclusive: 'Inconclusive',
};

export const ACTION_LABELS: Record<TriageAction, string> = {
  allow: 'Allow',
  warn: 'Warn',
  hold: 'Hold',
};

export function formatInferenceMs(ms: number): string {
  if (ms < 1) {
    return 'under 1 ms';
  }
  return `${ms.toFixed(2)} ms`;
}
