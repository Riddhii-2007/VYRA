import {
  applyBenignContextToAiSignal,
  type AiConceptKind,
  type AiSignalFinding,
  type RuleAiCooperation,
} from './aiSignal';
import type { DetectionCategory, MessageDetectionResult } from './types';

function conceptMatchesRuleCategory(
  concept: AiConceptKind,
  category: DetectionCategory
): boolean {
  if (concept === 'possible_indirect_threat') {
    return category === 'threat';
  }
  if (concept === 'possible_grooming_coercion') {
    return (
      category === 'coercion_blackmail' ||
      category === 'sexual_harassment' ||
      category === 'sweet_talk_probing'
    );
  }
  if (concept === 'possible_pii_probing') {
    return category === 'personal_info' || category === 'sweet_talk_probing';
  }
  if (concept === 'possible_pressure') {
    return (
      category === 'pressure_after_refusal' ||
      category === 'contact_after_refusal'
    );
  }
  if (concept === 'possible_surveillance') {
    return category === 'threat';
  }
  return false;
}

/**
 * Reconciles deterministic rule-based results with an optional on-device AI
 * finding while preserving strict safety invariants:
 *
 * 1. Rule-based `action` (`allow`/`warn`/`hold`), `category`, `reason`,
 *    `matchedRules`, and `progression` are NEVER modified or downgraded.
 * 2. Uncertain, inconclusive, or unavailable AI signals never trigger actions.
 * 3. Disagreements between rules and AI are surfaced transparently.
 * 4. Duplicate alerts targeting the same concept/category are deduplicated.
 * 5. Raw message text is never copied into `aiCooperation`.
 */
export function reconcileRuleAndAiFindings(
  ruleResult: MessageDetectionResult,
  rawAiFinding: AiSignalFinding,
  normalizedText?: string
): {
  result: MessageDetectionResult;
  aiSignal: AiSignalFinding;
  cooperation: RuleAiCooperation;
} {
  const hasHighRiskRuleHit =
    ruleResult.action === 'hold' ||
    ruleResult.category === 'threat' ||
    ruleResult.category === 'coercion_blackmail' ||
    ruleResult.category === 'sexual_harassment';

  const aiSignal =
    typeof normalizedText === 'string' && normalizedText.length > 0
      ? applyBenignContextToAiSignal(
          normalizedText,
          rawAiFinding,
          hasHighRiskRuleHit
        )
      : rawAiFinding;

  const ruleFlagged =
    ruleResult.action === 'warn' || ruleResult.action === 'hold';

  let cooperation: RuleAiCooperation;

  if (aiSignal.status === 'unavailable') {
    cooperation = {
      source: 'rule_based',
      disagreement: 'unavailable',
      ruleActionPreserved: true,
      deduplicated: false,
      summary:
        'Evaluated with deterministic rules only (on-device ML signal unavailable).',
      uncertaintyNote: aiSignal.uncertaintyNote,
    };
  } else if (aiSignal.status === 'inconclusive') {
    cooperation = {
      source: 'rule_and_on_device_ml',
      disagreement: 'inconclusive',
      ruleActionPreserved: true,
      deduplicated: false,
      summary: ruleFlagged
        ? 'On-device ML signal was inconclusive; existing rule-based warning/hold remains unchanged.'
        : 'On-device ML signal was inconclusive; no warning was added.',
      uncertaintyNote:
        aiSignal.uncertaintyNote ??
        'Model score fell in an uncertain band; treat as inconclusive.',
    };
  } else if (aiSignal.status === 'no_sign') {
    if (ruleFlagged) {
      cooperation = {
        source: 'rule_and_on_device_ml',
        disagreement: 'ai_missed_rule_warning',
        ruleActionPreserved: true,
        deduplicated: false,
        summary:
          'Rule-based check flagged this message while the on-device ML model saw no sign. Existing rule warning/hold is strictly preserved.',
        uncertaintyNote:
          'AI disagreement never lowers a rule-based warning or releases held content.',
      };
    } else {
      cooperation = {
        source: 'rule_and_on_device_ml',
        disagreement: 'no_signal',
        ruleActionPreserved: true,
        deduplicated: false,
        summary: 'Neither rule-based checks nor on-device ML flagged this message.',
        uncertaintyNote: null,
      };
    }
  } else {
    // aiSignal.status === 'possible_signal'
    if (ruleFlagged) {
      const deduplicated = conceptMatchesRuleCategory(
        aiSignal.concept,
        ruleResult.category
      );
      cooperation = {
        source: 'rule_and_on_device_ml',
        disagreement: 'aligned',
        ruleActionPreserved: true,
        deduplicated,
        summary: deduplicated
          ? 'On-device ML aligned with the existing rule-based category (deduplicated into one review signal).'
          : 'Both rule-based check and on-device ML noted signals on this message; rule action remains authoritative.',
        uncertaintyNote: aiSignal.uncertaintyNote,
      };
    } else {
      cooperation = {
        source: 'rule_and_on_device_ml',
        disagreement: 'ai_additional_lead',
        ruleActionPreserved: true,
        deduplicated: false,
        summary:
          'Rule-based checks allowed this message, while on-device ML noted a possible contextual lead for review only (does not auto-hold or prove harassment).',
        uncertaintyNote:
          aiSignal.uncertaintyNote ??
          'Uncalibrated ML lead only; human review recommended.',
      };
    }
  }

  return {
    result: {
      ...ruleResult,
      aiSignal,
      aiCooperation: cooperation,
    },
    aiSignal,
    cooperation,
  };
}
