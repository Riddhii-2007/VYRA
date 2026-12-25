import type { AiReviewApiResult, RedactedMessagePayload } from './types';

const DEFAULT_AI_REVIEW_URL = 'http://127.0.0.1:8001';

export function resolveAiReviewUrl(): string {
  const configured = import.meta.env.VITE_AI_REVIEW_API_URL;
  if (typeof configured === 'string' && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/, '');
  }
  return DEFAULT_AI_REVIEW_URL;
}

export interface SendAiReviewParams {
  redactedText: string;
  messages: RedactedMessagePayload[];
  localToken: string;
}

/**
 * Sends ONLY the user-approved redacted text and message list to the local
 * 127.0.0.1:8001 proxy. Never reads a token from any VITE_ environment variable.
 */
export async function requestAiCaseReview(
  params: SendAiReviewParams
): Promise<AiReviewApiResult> {
  const token = params.localToken.trim();
  if (!token) {
    return {
      ok: false,
      error:
        'Paste the local service token printed when the AI review backend started.',
    };
  }

  if (params.messages.length === 0 || !params.redactedText.trim()) {
    return {
      ok: false,
      error: 'There are no messages in the redacted preview to send.',
    };
  }

  const baseUrl = resolveAiReviewUrl();
  const payload = {
    redactedText: params.redactedText,
    messages: params.messages,
    consentConfirmed: true,
  };

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/ai-review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-VYRA-Local-Token': token,
      },
      body: JSON.stringify(payload),
    });
  } catch {
    return {
      ok: false,
      error:
        'Could not reach the local AI review service (offline or not started on 127.0.0.1:8001).',
    };
  }

  if (!response.ok) {
    let detail = `AI review request failed (status ${response.status}).`;
    try {
      const errBody = (await response.json()) as { detail?: unknown };
      if (typeof errBody.detail === 'string' && errBody.detail.trim()) {
        detail = errBody.detail.trim();
      }
    } catch {
      // Keep generic message if error body is not JSON.
    }
    return { ok: false, error: detail };
  }

  try {
    const data = (await response.json()) as {
      claims?: unknown;
      model?: unknown;
      zdrEnforced?: unknown;
      dataCollectionDenied?: unknown;
    };
    if (
      !Array.isArray(data.claims) ||
      typeof data.model !== 'string' ||
      data.zdrEnforced !== true ||
      data.dataCollectionDenied !== true
    ) {
      return {
        ok: false,
        error:
          'Local AI service response did not confirm zero data retention. No claims were shown.',
      };
    }

    const claims = data.claims.filter(
      (item): item is { messageId: string; claim: string; quote: string } =>
        Boolean(
          item &&
            typeof item === 'object' &&
            typeof (item as { messageId?: unknown }).messageId === 'string' &&
            typeof (item as { claim?: unknown }).claim === 'string' &&
            typeof (item as { quote?: unknown }).quote === 'string'
        )
    );

    return {
      ok: true,
      claims,
      model: data.model,
      zdrEnforced: true,
      dataCollectionDenied: true,
    };
  } catch {
    return {
      ok: false,
      error: 'Could not read the AI review response. No claims were shown.',
    };
  }
}
