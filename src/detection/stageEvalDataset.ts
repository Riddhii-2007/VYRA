import type { StageEvalDataset } from './stageEval';

/**
 * Independent, blind-reviewed stage-level evaluation dataset placeholder.
 *
 * Intentionally kept EMPTY until independent reviewers (who have not read
 * `src/detection/rules.ts` or `src/detection/progression.ts`) supply
 * de-identified, fictional multi-turn conversations with expected stages.
 *
 * Never paste real people's conversations or private details (Aadhaar, PAN,
 * bank account, IFSC, card number, UPI ID, OTP, phone number, or address).
 * Never fabricate blind-review labels or merge with `LABELLED_TEST_SET`.
 */
export const STAGE_EVAL_BLIND_SET: StageEvalDataset = {
  datasetId: 'stage-eval-blind-v1',
  datasetKind: 'blind_reviewed',
  reviewerCount: 0,
  items: [],
};
