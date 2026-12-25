import {
  findPrivateDetails,
  maskPrivateDetails,
} from '../detection/privateDetails';
import {
  ACTION_LABELS,
  CATEGORY_LABELS,
  type MessageDetectionResult,
} from '../detection/types';
import type { Account, Incident, Message } from '../types/domain';
import { formatFullTime } from './format';

export const HELD_MESSAGE_PLACEHOLDER =
  '[Held message hidden in Protected View]';

export interface ComplaintOptions {
  /** Default false: real sender handles are included unless user hides them. */
  hideHandles: boolean;
  /** Default false: private details stay masked unless user explicitly opts in. */
  includeUnmaskedPrivateDetails: boolean;
  /** Default false: held messages stay hidden unless user explicitly confirms. */
  includeHeldMessages: boolean;
}

export const INITIAL_COMPLAINT_OPTIONS: ComplaintOptions = {
  hideHandles: false,
  includeUnmaskedPrivateDetails: false,
  includeHeldMessages: false,
};

export interface ComplaintTimelineItem {
  messageId: string;
  positionLabel: string;
  accountLabel: string;
  claimedAt: string;
  importedAt: string;
  displayText: string;
  isHeld: boolean;
  signalLabel: string;
}

export interface GeneratedComplaintPack {
  summaryLines: string[];
  timelineItems: ComplaintTimelineItem[];
  platformDraft: string;
  cybercrimeDraft: string;
}

function aliasForIndex(index: number): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  if (index < letters.length) {
    return `Account ${letters[index]}`;
  }
  return `Account ${index + 1}`;
}

function buildAccountLabels(
  sortedMessages: Message[],
  accounts: Account[],
  hideHandles: boolean
): Map<string, string> {
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const labels = new Map<string, string>();
  let incomingIndex = 0;

  for (const msg of sortedMessages) {
    if (msg.direction === 'outgoing') {
      labels.set(msg.accountId, 'My reply');
      continue;
    }
    if (labels.has(msg.accountId)) {
      continue;
    }
    if (hideHandles) {
      labels.set(msg.accountId, aliasForIndex(incomingIndex));
      incomingIndex += 1;
    } else {
      const acc = accountById.get(msg.accountId);
      labels.set(
        msg.accountId,
        acc ? `${acc.displayName} (${acc.handle})` : msg.accountId
      );
    }
  }

  return labels;
}

export function buildComplaintPack(
  incident: Incident,
  accounts: Account[],
  allMessages: Message[],
  detectionResults: Map<string, MessageDetectionResult>,
  options: ComplaintOptions
): GeneratedComplaintPack {
  const savedSet = new Set(incident.messageIds);
  const sorted = allMessages
    .filter((m) => savedSet.has(m.id))
    .sort(
      (a, b) =>
        new Date(a.claimedAt).getTime() - new Date(b.claimedAt).getTime()
    );

  const accountLabels = buildAccountLabels(
    sorted,
    accounts,
    options.hideHandles
  );

  const incomingAccountIds = Array.from(
    new Set(
      sorted.filter((m) => m.direction === 'incoming').map((m) => m.accountId)
    )
  );
  const listedAccounts = incomingAccountIds.map(
    (id) => accountLabels.get(id) ?? id
  );

  const timelineItems: ComplaintTimelineItem[] = sorted.map((msg, idx) => {
    const detection = detectionResults.get(msg.id);
    const isHeld = detection?.action === 'hold';
    const rawOrMasked = options.includeUnmaskedPrivateDetails
      ? msg.text
      : maskPrivateDetails(msg.text);
    const displayText =
      isHeld && !options.includeHeldMessages
        ? HELD_MESSAGE_PLACEHOLDER
        : rawOrMasked;

    const signalLabel = detection
      ? `Rule-based signal: ${ACTION_LABELS[detection.action]} (${CATEGORY_LABELS[detection.category]})`
      : 'Not analysed';

    return {
      messageId: msg.id,
      positionLabel: `Entry ${idx + 1}`,
      accountLabel: accountLabels.get(msg.accountId) ?? msg.accountId,
      claimedAt: msg.claimedAt,
      importedAt: msg.importedAt,
      displayText,
      isHeld,
      signalLabel,
    };
  });

  const heldCount = timelineItems.filter((item) => item.isHeld).length;
  const firstClaimed =
    sorted.length > 0 ? formatFullTime(sorted[0]!.claimedAt) : null;
  const lastClaimed =
    sorted.length > 0
      ? formatFullTime(sorted[sorted.length - 1]!.claimedAt)
      : null;

  const summaryLines: string[] = [
    `Case title: ${incident.title}`,
    `Saved messages: ${sorted.length} (${incomingAccountIds.length} separate incoming ${
      incomingAccountIds.length === 1 ? 'account' : 'accounts'
    }).`,
  ];

  if (listedAccounts.length > 0) {
    summaryLines.push(`Accounts listed: ${listedAccounts.join(', ')}.`);
  }
  if (firstClaimed && lastClaimed) {
    summaryLines.push(`Claimed message window: ${firstClaimed} to ${lastClaimed}.`);
  }
  if (heldCount > 0) {
    summaryLines.push(
      `Messages held in Protected View by local rule-based checks: ${heldCount}.`
    );
  }
  if (incident.isSimulated) {
    summaryLines.push(
      'Data note: This summary uses fictional demo data (Simulated environment).'
    );
  }
  summaryLines.push(
    'Scope note: Messages are listed separately by account. VYRA does not claim these accounts are linked or operated by the same person.'
  );
  summaryLines.push(
    'Detection note: Rule-based checks are signals only, not legal or technical proof.'
  );

  const timelineText =
    timelineItems.length === 0
      ? 'No messages are currently saved in this case.'
      : timelineItems
          .map(
            (item) =>
              `${item.positionLabel} | ${item.accountLabel} | Claimed: ${formatFullTime(item.claimedAt)} | Imported: ${formatFullTime(item.importedAt)}\n${item.displayText}`
          )
          .join('\n\n');

  const platformDraft = [
    'Subject: Report of unwanted and harassing messages',
    '',
    'Hello Trust and Safety team,',
    '',
    'I am reporting the messages listed below from the following account(s):',
    listedAccounts.length > 0 ? listedAccounts.join(', ') : '[Add account handle]',
    '',
    'I have kept copies of these messages with their claimed timestamps and when I recorded them. Please review this report according to your safety policies and let me know what else you need.',
    '',
    'Saved timeline:',
    timelineText,
    '',
    'Please reply to me through the official support channel.',
    '[Your name / contact, if you choose to add it]',
  ].join('\n');

  const cybercrimeDraft = [
    'Subject: Written complaint summary for review before submission',
    '',
    'To the Cyber Crime Reporting Officer,',
    '',
    `Case title: ${incident.title}`,
    `Total saved messages: ${sorted.length}`,
    `Separate incoming account(s) listed: ${
      listedAccounts.length > 0 ? listedAccounts.join(', ') : '[Add account handle]'
    }`,
    firstClaimed && lastClaimed
      ? `Claimed time range: ${firstClaimed} to ${lastClaimed}`
      : 'Claimed time range: [Add dates]',
    '',
    'Summary:',
    'The messages recorded below were saved by me on my own device for documentation.',
    incident.isSimulated
      ? 'Note: This draft currently contains fictional demo data (Simulated environment).'
      : '',
    '',
    'Chronological log:',
    timelineText,
    '',
    'Submitted by:',
    '[Your name / contact details, if you choose to add them]',
    'Helpline reference: 1930 | Emergency: 112 | Portal: cybercrime.gov.in',
  ]
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
    .join('\n');

  return {
    summaryLines,
    timelineItems,
    platformDraft,
    cybercrimeDraft,
  };
}

/**
 * Scrubs held message text and private details that came from saved messages
 * out of an edited draft on auto-lock or Quick hide, while preserving the
 * user's own edits (including phone numbers or contact details she typed).
 */
export function scrubDraftOnLock(
  draft: string,
  allMessages: Message[],
  detectionResults: Map<string, MessageDetectionResult>
): string {
  let scrubbed = draft;

  const heldCandidates: string[] = [];
  for (const msg of allMessages) {
    if (detectionResults.get(msg.id)?.action !== 'hold') {
      continue;
    }
    if (msg.text.trim().length > 0) {
      heldCandidates.push(msg.text);
      const masked = maskPrivateDetails(msg.text);
      if (masked !== msg.text) {
        heldCandidates.push(masked);
      }
    }
  }

  // Replace longest strings first so overlapping substrings cannot leak fragments.
  heldCandidates.sort((a, b) => b.length - a.length);
  for (const candidate of heldCandidates) {
    if (scrubbed.includes(candidate)) {
      scrubbed = scrubbed.split(candidate).join(HELD_MESSAGE_PLACEHOLDER);
    }
  }

  // Collect ONLY private-detail literals originating in saved messages.
  const messageSecrets = new Map<string, string>();
  for (const msg of allMessages) {
    const spans = findPrivateDetails(msg.text);
    for (const span of spans) {
      const literal = msg.text.slice(span.start, span.end);
      if (literal.length > 0) {
        messageSecrets.set(literal, span.mask);
      }
    }
  }

  const orderedSecrets = Array.from(messageSecrets.entries()).sort(
    ([a], [b]) => b.length - a.length
  );
  for (const [literal, mask] of orderedSecrets) {
    if (scrubbed.includes(literal)) {
      scrubbed = scrubbed.split(literal).join(mask);
    }
  }

  return scrubbed;
}
