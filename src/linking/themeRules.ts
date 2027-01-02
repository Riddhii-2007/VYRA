import type { MessageDetectionResult } from '../detection/types';

export interface ThreatThemeDefinition {
  id: string;
  label: string;
  ruleIds: ReadonlySet<string>;
}

/**
 * Maps deterministic Warn/Hold rule IDs into narrow harassment themes.
 * Deliberately excludes `refusal`, `closing-after-refusal`, and passive
 * `pii-exposed-*` matches so harmless messages sharing a phone number or
 * address are not falsely grouped as coordinated harassment.
 */
export const THREAT_THEMES: readonly ThreatThemeDefinition[] = [
  {
    id: 'location_intimidation',
    label: 'Location-based intimidation',
    ruleIds: new Set(['threat-en-location', 'threat-en-location-possessive']),
  },
  {
    id: 'harm_intimidation',
    label: 'Threat or intimidation',
    ruleIds: new Set([
      'threat-en-harm',
      'threat-hinglish',
      'threat-hi',
      'threat-te',
      'threat-te-roman',
    ]),
  },
  {
    id: 'coercion_blackmail',
    label: 'Coercion or blackmail',
    ruleIds: new Set([
      'coercion-en',
      'coercion-hinglish',
      'coercion-hi',
      'coercion-te',
      'coercion-te-roman',
    ]),
  },
  {
    id: 'sexual_harassment',
    label: 'Unwanted sexual request',
    ruleIds: new Set([
      'sexual-en',
      'sexual-hinglish',
      'sexual-hi',
      'sexual-te',
      'sexual-te-roman',
    ]),
  },
  {
    id: 'personal_info_request',
    label: 'Request for personal details',
    ruleIds: new Set([
      'pii-request-en',
      'pii-request-hinglish',
      'pii-request-hi',
      'pii-request-te',
      'pii-request-te-roman',
    ]),
  },
  {
    id: 'refusal_pressure',
    label: 'Pressure after refusal',
    ruleIds: new Set(['pressure-after-refusal']),
  },
];

export interface MatchedTheme {
  id: string;
  label: string;
}

/**
 * True when a detection result has at least one active Warn/Hold rule hit
 * that is NOT purely a passive `pii-exposed-*` match. Keeps themeRules and
 * accountLinker aligned on what counts as an active harassment/risk signal.
 */
export function hasActiveHarassmentHit(
  detection: MessageDetectionResult | undefined
): boolean {
  if (
    !detection ||
    (detection.action !== 'warn' && detection.action !== 'hold')
  ) {
    return false;
  }
  return detection.matchedRules.some(
    (hit) =>
      (hit.severity === 'warn' || hit.severity === 'hold') &&
      !hit.ruleId.startsWith('pii-exposed-')
  );
}

export function extractThreatThemes(
  detection: MessageDetectionResult | undefined
): MatchedTheme[] {
  if (!hasActiveHarassmentHit(detection) || !detection) {
    return [];
  }

  const matchedRuleIds = new Set(
    detection.matchedRules
      .filter(
        (hit) =>
          (hit.severity === 'warn' || hit.severity === 'hold') &&
          !hit.ruleId.startsWith('pii-exposed-')
      )
      .map((hit) => hit.ruleId)
  );

  const themes: MatchedTheme[] = [];
  for (const theme of THREAT_THEMES) {
    for (const ruleId of theme.ruleIds) {
      if (matchedRuleIds.has(ruleId)) {
        themes.push({ id: theme.id, label: theme.label });
        break;
      }
    }
  }
  return themes;
}
