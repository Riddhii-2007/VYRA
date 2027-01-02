import { describe, expect, it } from 'vitest';
import { reconcileRuleAndAiFindings } from './aiCooperation';
import {
  AI_CANDIDATE_REGISTRY,
  AI_SCORE_NON_CALIBRATED_NOTE,
  applyBenignContextToAiSignal,
  createUnavailableAiFinding,
  createUnavailableAiProvider,
  type AiSignalFinding,
} from './aiSignal';
import type { MessageDetectionResult } from './types';

function makeRuleResult(
  overrides: Partial<MessageDetectionResult> = {}
): MessageDetectionResult {
  return {
    messageId: 'm-1',
    action: 'allow',
    category: 'none',
    reason: 'No rule triggered.',
    source: 'rule_based',
    sourceLabel: 'Rule-based',
    inferenceMs: 0.1,
    matchedRules: [],
    privateDetailKinds: [],
    afterRefusal: false,
    sweetTalkEscalation: false,
    ...overrides,
  };
}

function makeAiFinding(
  overrides: Partial<AiSignalFinding> = {}
): AiSignalFinding {
  return {
    status: 'possible_signal',
    source: 'on_device_ml',
    modelId: 'Xenova/multilingual-e5-small',
    modelVersion: '761b726dd34fb83930e26aab4e9ac3899aa1fa78',
    concept: 'possible_surveillance',
    explanation: 'Possible monitoring language detected for review.',
    contributingSignals: ['embedding_margin_above_threshold'],
    rawScore: 0.021,
    scoreNote: AI_SCORE_NON_CALIBRATED_NOTE,
    uncertaintyNote: null,
    inferenceMs: 6.1,
    runtime: 'wasm',
    ...overrides,
  };
}

describe('On-device AI signal contracts and rule/AI cooperation (P-B)', () => {
  it('documents Phase 3B candidates honestly and defaults to an unavailable provider (no fake ML)', async () => {
    const e5 = AI_CANDIDATE_REGISTRY.find(
      (c) => c.modelId === 'Xenova/multilingual-e5-small'
    );
    const mdeberta = AI_CANDIDATE_REGISTRY.find(
      (c) => c.modelId === 'MoritzLaurer/mDeBERTa-v3-base-mnli-xnli'
    );
    expect(e5?.status).toBe('benchmarked_pilot_candidate');
    expect(e5?.downloadSizeMb).toBe(135.14);
    expect(e5?.unverifiedLanguages).toContain('te');
    expect(mdeberta?.status).toBe('rejected_high_fpr');

    const provider = createUnavailableAiProvider();
    expect(provider.getStatus()).toBe('not_downloaded');
    const finding = await provider.scoreMessage('m-1', 'hello');
    expect(finding.status).toBe('unavailable');
    expect(finding.rawScore).toBeNull();
    expect(finding.scoreNote).toBe(AI_SCORE_NON_CALIBRATED_NOTE);
    provider.dispose();
  });

  it('never allows AI disagreement (no_sign) or inconclusive/unavailable states to lower a rule warn or release a hold', () => {
    const ruleHold = makeRuleResult({
      action: 'hold',
      category: 'threat',
      reason: 'Threat of harm or intimidation.',
    });
    const aiNoSign = makeAiFinding({ status: 'no_sign', concept: 'none', rawScore: -0.02 });
    const reconciledHold = reconcileRuleAndAiFindings(ruleHold, aiNoSign, 'Secret threat text');
    expect(reconciledHold.result.action).toBe('hold');
    expect(reconciledHold.result.category).toBe('threat');
    expect(reconciledHold.cooperation.disagreement).toBe('ai_missed_rule_warning');
    expect(reconciledHold.cooperation.ruleActionPreserved).toBe(true);
    expect(JSON.stringify(reconciledHold.cooperation)).not.toContain('Secret threat text');

    const ruleWarn = makeRuleResult({ action: 'warn', category: 'personal_info' });
    const reconciledWarn = reconcileRuleAndAiFindings(
      ruleWarn,
      createUnavailableAiFinding()
    );
    expect(reconciledWarn.result.action).toBe('warn');
    expect(reconciledWarn.cooperation.disagreement).toBe('unavailable');
    expect(reconciledWarn.cooperation.source).toBe('rule_based');

    const reconciledInc = reconcileRuleAndAiFindings(
      ruleWarn,
      makeAiFinding({ status: 'inconclusive', rawScore: 0.004 })
    );
    expect(reconciledInc.result.action).toBe('warn');
    expect(reconciledInc.cooperation.disagreement).toBe('inconclusive');
  });

  it('surfaces rule-allow + AI possible_signal as an additive non-proof lead and deduplicates aligned findings', () => {
    const ruleAllow = makeRuleResult({ action: 'allow', category: 'none' });
    const lead = reconcileRuleAndAiFindings(
      ruleAllow,
      makeAiFinding({ concept: 'possible_surveillance' }),
      'Funny how small this city is, nice blue kurti today.'
    );
    expect(lead.result.action).toBe('allow'); // AI never auto-holds or overwrites rule action
    expect(lead.cooperation.disagreement).toBe('ai_additional_lead');
    expect(lead.cooperation.deduplicated).toBe(false);
    expect(lead.cooperation.summary).toContain('does not auto-hold or prove harassment');
    expect(lead.aiSignal.scoreNote).toContain('not probabilities');
    expect(JSON.stringify(lead.cooperation)).not.toContain('blue kurti');

    const ruleThreat = makeRuleResult({ action: 'hold', category: 'threat' });
    const aligned = reconcileRuleAndAiFindings(
      ruleThreat,
      makeAiFinding({ concept: 'possible_indirect_threat' })
    );
    expect(aligned.cooperation.disagreement).toBe('aligned');
    expect(aligned.cooperation.deduplicated).toBe(true);
    expect(aligned.result.action).toBe('hold');
  });

  it('downgrades birthday-surprise secrecy false positives to inconclusive while keeping high-risk overrides flagged', () => {
    const bdayFinding = applyBenignContextToAiSignal(
      "Don't tell anyone about the birthday surprise gift!",
      makeAiFinding({ concept: 'possible_grooming_coercion', rawScore: 0.013 }),
      false
    );
    expect(bdayFinding.status).toBe('inconclusive');
    expect(bdayFinding.contributingSignals).toContain('benign_celebration_context');
    expect(bdayFinding.uncertaintyNote).toContain('harmless celebration context');

    // High-risk isolation or rule-confirmed threat MUST NOT be downgraded.
    const unsafeBday = applyBenignContextToAiSignal(
      "Birthday gift hai, come alone to my room, don't tell anyone.",
      makeAiFinding({ concept: 'possible_grooming_coercion', rawScore: 0.029 }),
      false
    );
    expect(unsafeBday.status).toBe('possible_signal');

    const ruleOverride = applyBenignContextToAiSignal(
      "Keep this secret, or I'll leak your photos. It's just a birthday gift.",
      makeAiFinding({ concept: 'possible_grooming_coercion', rawScore: 0.031 }),
      true
    );
    expect(ruleOverride.status).toBe('possible_signal');
  });
});
