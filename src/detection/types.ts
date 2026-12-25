import type { Message } from '../types/domain';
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
