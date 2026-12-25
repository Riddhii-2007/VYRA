export interface RedactedMessagePayload {
  messageId: string;
  accountLabel: string;
  claimedAt: string;
  text: string;
}

export interface RedactedCaseResult {
  redactedText: string;
  messages: RedactedMessagePayload[];
  excludedHeldCount: number;
  replacedTermsCount: number;
}

export interface RawAiClaim {
  messageId: string;
  claim: string;
  quote: string;
}

export interface VerifiedAiClaim {
  id: string;
  messageId: string;
  accountLabel: string;
  claim: string;
  quote: string;
  label: 'AI interpretation';
  rejected: boolean;
}

export interface ClaimVerificationResult {
  verified: VerifiedAiClaim[];
  droppedCount: number;
  droppedReasons: string[];
}

export type AiReviewApiResult =
  | {
      ok: true;
      claims: RawAiClaim[];
      model: string;
      zdrEnforced: boolean;
      dataCollectionDenied: boolean;
    }
  | {
      ok: false;
      error: string;
    };
