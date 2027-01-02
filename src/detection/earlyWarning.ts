import type { Message } from '../types/domain';
import { compareMessagesChronologically } from './progression';
import { analyzeMessagesWithRules } from './rules';
import type { DetectionCategory, TriageAction } from './types';

export interface EarlyWarningPoint {
  messageId: string;
  /** Human-readable position and time, e.g. "Message 3, 10:47 pm". */
  displayLabel: string;
  action: TriageAction;
  category: DetectionCategory;
  incomingOrder: number;
}

export interface EarlyWarningRow {
  messageId: string;
  displayLabel: string;
  direction: 'incoming' | 'outgoing';
  singleAction: TriageAction;
  singleCategory: DetectionCategory;
  buildUpAction: TriageAction;
  buildUpCategory: DetectionCategory;
}

export interface EarlyWarningComparison {
  firstSingleReaction: EarlyWarningPoint | null;
  firstBuildUpWarning: EarlyWarningPoint | null;
  firstSingleHold: EarlyWarningPoint | null;
  firstBuildUpHold: EarlyWarningPoint | null;
  /**
   * Number of incoming messages earlier that build-up warned compared with
   * single-message check. `0` means same message; `null` means one or both
   * modes did not warn (check the two points directly).
   */
  incomingMessagesEarlier: number | null;
  summary: string;
  rows: EarlyWarningRow[];
}

function isWarning(action: TriageAction): boolean {
  return action === 'warn' || action === 'hold';
}

export function formatComparisonLabel(
  oneBasedIndex: number,
  claimedAt: string
): string {
  const date = new Date(claimedAt);
  if (Number.isNaN(date.getTime())) {
    return `Message ${oneBasedIndex}`;
  }
  const timeText = new Intl.DateTimeFormat('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
    .format(date)
    .toLowerCase();
  return `Message ${oneBasedIndex}, ${timeText}`;
}

/**
 * Compares real single-message detection (`analyzeMessagesWithRules([msg])`)
 * against real conversation build-up detection (`analyzeMessagesWithRules(sorted)`)
 * without tuning or altering any rule output.
 */
export function compareEarlyWarning(
  threadMessages: Message[]
): EarlyWarningComparison {
  const sorted = [...threadMessages].sort(compareMessagesChronologically);

  const buildUpResults = analyzeMessagesWithRules(sorted);
  const buildUpById = new Map(buildUpResults.map((r) => [r.messageId, r]));

  let incomingCount = 0;
  let firstSingleReaction: EarlyWarningPoint | null = null;
  let firstBuildUpWarning: EarlyWarningPoint | null = null;
  let firstSingleHold: EarlyWarningPoint | null = null;
  let firstBuildUpHold: EarlyWarningPoint | null = null;
  const rows: EarlyWarningRow[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const msg = sorted[i]!;
    if (msg.direction === 'incoming') {
      incomingCount += 1;
    }

    const displayLabel = formatComparisonLabel(i + 1, msg.claimedAt);
    const single = analyzeMessagesWithRules([msg])[0]!;
    const buildUp = buildUpById.get(msg.id)!;

    if (
      msg.direction === 'incoming' &&
      !firstSingleReaction &&
      isWarning(single.action)
    ) {
      firstSingleReaction = {
        messageId: msg.id,
        displayLabel,
        action: single.action,
        category: single.category,
        incomingOrder: incomingCount,
      };
    }

    if (
      msg.direction === 'incoming' &&
      !firstBuildUpWarning &&
      isWarning(buildUp.action)
    ) {
      firstBuildUpWarning = {
        messageId: msg.id,
        displayLabel,
        action: buildUp.action,
        category: buildUp.category,
        incomingOrder: incomingCount,
      };
    }

    if (
      msg.direction === 'incoming' &&
      !firstSingleHold &&
      single.action === 'hold'
    ) {
      firstSingleHold = {
        messageId: msg.id,
        displayLabel,
        action: single.action,
        category: single.category,
        incomingOrder: incomingCount,
      };
    }

    if (
      msg.direction === 'incoming' &&
      !firstBuildUpHold &&
      buildUp.action === 'hold'
    ) {
      firstBuildUpHold = {
        messageId: msg.id,
        displayLabel,
        action: buildUp.action,
        category: buildUp.category,
        incomingOrder: incomingCount,
      };
    }

    rows.push({
      messageId: msg.id,
      displayLabel,
      direction: msg.direction,
      singleAction: single.action,
      singleCategory: single.category,
      buildUpAction: buildUp.action,
      buildUpCategory: buildUp.category,
    });
  }

  let incomingMessagesEarlier: number | null = null;
  let summary = 'No warning in either check.';

  if (firstSingleReaction && firstBuildUpWarning) {
    incomingMessagesEarlier =
      firstSingleReaction.incomingOrder - firstBuildUpWarning.incomingOrder;
    if (incomingMessagesEarlier > 0) {
      summary = `Build-up detection warned ${incomingMessagesEarlier} incoming ${
        incomingMessagesEarlier === 1 ? 'message' : 'messages'
      } earlier.`;
    } else if (incomingMessagesEarlier === 0) {
      summary = 'Both checks first reacted on the same message.';
    } else {
      const later = Math.abs(incomingMessagesEarlier);
      summary = `Single-message check reacted ${later} incoming ${
        later === 1 ? 'message' : 'messages'
      } earlier.`;
    }
  } else if (firstBuildUpWarning && !firstSingleReaction) {
    summary = `Build-up detection warned at ${firstBuildUpWarning.displayLabel}; single-message check gave no warning.`;
  } else if (firstSingleReaction && !firstBuildUpWarning) {
    summary = `Single-message check reacted at ${firstSingleReaction.displayLabel}; build-up detection gave no warning.`;
  }

  return {
    firstSingleReaction,
    firstBuildUpWarning,
    firstSingleHold,
    firstBuildUpHold,
    incomingMessagesEarlier,
    summary,
    rows,
  };
}
