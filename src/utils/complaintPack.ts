import {
  findPrivateDetails,
  maskPrivateDetails,
} from '../detection/privateDetails';
import {
  ACTION_LABELS,
  CATEGORY_LABELS,
  PROGRESSION_STAGE_LABELS,
  type MessageDetectionResult,
} from '../detection/types';
import type {
  ChainVerificationResult,
  SealedEvidenceEntry,
} from '../crypto/chain-types';
import {
  MANIPULATION_VERDICT_LABELS,
  type StoredManipulationCheck,
} from '../media/imageForensics';
import type {
  Account,
  Incident,
  MediaItem,
  Message,
  ProvenanceLevel,
} from '../types/domain';
import { formatFullTime } from './format';

export const HELD_MESSAGE_PLACEHOLDER =
  '[Held message hidden in Protected View]';
export const HELD_MEDIA_PLACEHOLDER = 'Held image (Protected View)';

export interface VictimProvidedDetails {
  displayName: string;
  contactInfo: string;
  incidentNote: string;
}

export const EMPTY_VICTIM_DETAILS: VictimProvidedDetails = {
  displayName: '',
  contactInfo: '',
  incidentNote: '',
};

export interface ComplaintEvidenceContext {
  mediaItems?: readonly MediaItem[];
  sealedEntries?: readonly SealedEvidenceEntry[];
  verification?: ChainVerificationResult | null;
  receiptStatus?: 'timestamped' | 'not_timestamped' | null;
  receiptServerTime?: string | null;
  signerFingerprint?: string | null;
  perceptualHashes?: Record<
    string,
    { hash: string | null; error: string | null }
  >;
  manipulationChecks?: Record<string, StoredManipulationCheck | null>;
  /** User-selected subset of message IDs to include. Omit to include all saved messages. */
  selectedMessageIds?: readonly string[];
  /** User-selected subset of media IDs to include. Omit to include all case media. */
  selectedMediaIds?: readonly string[];
  /** Optional user-entered victim details (kept in memory only, never fabricated). */
  victimDetails?: Partial<VictimProvidedDetails>;
}

export interface ComplaintEvidenceIndexEntry {
  id: string;
  recordKind: 'message' | 'media';
  sourceId: string;
  label: string;
  provenanceLevel: ProvenanceLevel;
  provenanceLabel: string;
  claimedAt: string | null;
  importedAt: string;
  sha256: string | null;
  chainRecordId: string | null;
  chainRecordHash: string | null;
  verificationLabel: string;
  dHash: string | null;
  manipulationSummary: string | null;
  isProtected: boolean;
  isSimulated: boolean;
}

export interface ComplaintIntegritySummary {
  vaultStatus: 'verified' | 'broken' | 'unverified' | 'not_sealed';
  recordCount: number;
  latestHash: string | null;
  signerFingerprint: string | null;
  receiptStatus: 'timestamped' | 'not_timestamped' | 'unavailable';
  receiptServerTime: string | null;
}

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
  /** Structured evidence index referencing actual selected case records. */
  evidenceIndex: ComplaintEvidenceIndexEntry[];
  /** Rule-based progression stage signals observed in selected messages. */
  progressionHighlights: string[];
  /** Honest list of missing or unverified details (never fabricated). */
  missingInformation: string[];
  /** Summary of local Evidence Vault chain & timestamp status. */
  integritySummary: ComplaintIntegritySummary;
  /** Environment classification reflecting actual selected case provenance. */
  environmentLabel:
    | 'Simulated environment'
    | 'Local case data'
    | 'Mixed (Simulated + real)';
}

function provenanceCodeLabel(level: ProvenanceLevel): string {
  if (level === 'IMPORTED_EXPORT') {
    return 'Imported from relay or export (IMPORTED_EXPORT)';
  }
  if (level === 'USER_SUBMITTED') {
    return 'Entered by you (USER_SUBMITTED)';
  }
  return 'Simulated capture (SIMULATED_CAPTURE)';
}

function resolveMsgProvenance(msg: Message): ProvenanceLevel {
  if (msg.provenanceLevel) {
    return msg.provenanceLevel;
  }
  if (
    !msg.isSimulated &&
    (msg.sourceLabel === 'Live (test bot)' ||
      msg.sourceLabel === 'Imported chat')
  ) {
    return 'IMPORTED_EXPORT';
  }
  if (msg.id.startsWith('msg-user-')) {
    return 'USER_SUBMITTED';
  }
  return 'SIMULATED_CAPTURE';
}

function safeFileName(raw: string | null | undefined): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  return trimmed.length > 0 ? trimmed : 'Unnamed image';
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
  options: ComplaintOptions,
  evidenceContext?: ComplaintEvidenceContext
): GeneratedComplaintPack {
  const savedSet = new Set(incident.messageIds);
  const selectedMsgSet = evidenceContext?.selectedMessageIds
    ? new Set(evidenceContext.selectedMessageIds)
    : null;
  const sorted = allMessages
    .filter((m) => savedSet.has(m.id) && (!selectedMsgSet || selectedMsgSet.has(m.id)))
    .sort((a, b) => {
      const ta = Date.parse(a.claimedAt);
      const tb = Date.parse(b.claimedAt);
      const aValid = Number.isFinite(ta);
      const bValid = Number.isFinite(tb);
      if (aValid && bValid && ta !== tb) return ta - tb;
      if (aValid && !bValid) return -1;
      if (!aValid && bValid) return 1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

  const allSavedInCase = allMessages.filter((m) => savedSet.has(m.id));
  const heldMediaIds = new Set<string>();
  for (const msg of allSavedInCase) {
    const isMsgHeld = detectionResults.get(msg.id)?.action === 'hold';
    if (isMsgHeld && !options.includeHeldMessages) {
      for (const mediaId of msg.mediaIds) {
        heldMediaIds.add(mediaId);
      }
    }
  }

  const allMediaById = new Map(
    (evidenceContext?.mediaItems ?? []).map((item) => [item.id, item])
  );
  const caseMediaIdSet = new Set<string>(incident.mediaIds);
  for (const msg of sorted) {
    for (const mediaId of msg.mediaIds) {
      caseMediaIdSet.add(mediaId);
    }
  }
  const selectedMediaSet = evidenceContext?.selectedMediaIds
    ? new Set(evidenceContext.selectedMediaIds)
    : null;
  const selectedMediaItems = Array.from(caseMediaIdSet)
    .filter((id) => !selectedMediaSet || selectedMediaSet.has(id))
    .map((id) => allMediaById.get(id))
    .filter((item): item is MediaItem => Boolean(item));

  const sealedByTarget = new Map<string, SealedEvidenceEntry>();
  for (const entry of evidenceContext?.sealedEntries ?? []) {
    const entryIncidentId =
      typeof entry.payload.incidentId === 'string'
        ? entry.payload.incidentId
        : undefined;
    if (entryIncidentId && entryIncidentId !== incident.id) {
      continue;
    }
    sealedByTarget.set(entry.targetId, entry);
  }

  const verification = evidenceContext?.verification ?? null;
  const sealedCount = evidenceContext?.sealedEntries?.length ?? 0;
  const integritySummary: ComplaintIntegritySummary = {
    vaultStatus:
      sealedCount === 0
        ? 'not_sealed'
        : verification === null
          ? 'unverified'
          : verification.valid
            ? 'verified'
            : 'broken',
    recordCount: sealedCount,
    latestHash:
      verification?.latestHash ??
      (sealedCount > 0
        ? evidenceContext!.sealedEntries![sealedCount - 1]!.recordHash
        : null),
    signerFingerprint: evidenceContext?.signerFingerprint ?? null,
    receiptStatus: evidenceContext?.receiptStatus ?? 'unavailable',
    receiptServerTime: evidenceContext?.receiptServerTime ?? null,
  };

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

  // Build structured evidence index referencing actual selected messages & media
  const evidenceIndex: ComplaintEvidenceIndexEntry[] = [];
  for (const [idx, msg] of sorted.entries()) {
    const detection = detectionResults.get(msg.id);
    const isProtected =
      detection?.action === 'hold' && !options.includeHeldMessages;
    const sealed = sealedByTarget.get(msg.id) ?? null;
    const provenanceLevel = resolveMsgProvenance(msg);
    const chainLabel = !sealed
      ? 'Not sealed in vault yet'
      : verification?.valid
        ? 'Sealed & hash chain valid'
        : verification && !verification.valid
          ? `Chain broken at ${verification.firstBrokenRecordId ?? 'unknown record'}`
          : 'Sealed (not verified yet)';
    evidenceIndex.push({
      id: `EVM-${String(idx + 1).padStart(3, '0')}`,
      recordKind: 'message',
      sourceId: msg.id,
      label: isProtected
        ? `${accountLabels.get(msg.accountId) ?? msg.accountId} · ${HELD_MESSAGE_PLACEHOLDER}`
        : `${accountLabels.get(msg.accountId) ?? msg.accountId}`,
      provenanceLevel,
      provenanceLabel: provenanceCodeLabel(provenanceLevel),
      claimedAt: msg.claimedAt,
      importedAt: msg.importedAt,
      sha256: null,
      chainRecordId: sealed?.id ?? null,
      chainRecordHash: sealed?.recordHash ?? null,
      verificationLabel: chainLabel,
      dHash: null,
      manipulationSummary: null,
      isProtected,
      isSimulated: msg.isSimulated,
    });
  }

  for (const [idx, item] of selectedMediaItems.entries()) {
    const isProtected = heldMediaIds.has(item.id);
    const sealed = sealedByTarget.get(item.id) ?? null;
    const provenanceLevel: ProvenanceLevel = item.isSimulated
      ? 'SIMULATED_CAPTURE'
      : sealed?.payload.provenanceLevel === 'IMPORTED_EXPORT'
        ? 'IMPORTED_EXPORT'
        : 'USER_SUBMITTED';
    const dHash =
      evidenceContext?.perceptualHashes?.[item.id]?.hash ??
      item.perceptualHash ??
      null;
    const manipCheck = evidenceContext?.manipulationChecks?.[item.id] ?? null;
    const manipulationSummary = manipCheck
      ? `${MANIPULATION_VERDICT_LABELS[manipCheck.verdict]} (on-device heuristic, not proof)`
      : null;
    const chainLabel = !sealed
      ? 'Not sealed in vault yet'
      : verification?.valid
        ? 'Sealed & hash chain valid'
        : verification && !verification.valid
          ? `Chain broken at ${verification.firstBrokenRecordId ?? 'unknown record'}`
          : 'Sealed (not verified yet)';
    evidenceIndex.push({
      id: `EVF-${String(idx + 1).padStart(3, '0')}`,
      recordKind: 'media',
      sourceId: item.id,
      label: isProtected ? HELD_MEDIA_PLACEHOLDER : safeFileName(item.fileName),
      provenanceLevel,
      provenanceLabel: provenanceCodeLabel(provenanceLevel),
      claimedAt: item.createdAt,
      importedAt: sealed?.importedAt ?? item.createdAt,
      sha256: item.sha256,
      chainRecordId: sealed?.id ?? null,
      chainRecordHash: sealed?.recordHash ?? null,
      verificationLabel: chainLabel,
      dHash,
      manipulationSummary,
      isProtected,
      isSimulated: item.isSimulated,
    });
  }

  // Extract real rule-based progression signals (never fabricated)
  const progressionHighlights: string[] = [];
  for (const msg of sorted) {
    const detection = detectionResults.get(msg.id);
    const prog = detection?.progression;
    if (!prog) {
      continue;
    }
    const accountLabel = accountLabels.get(msg.accountId) ?? msg.accountId;
    const timeLabel = formatFullTime(msg.claimedAt);
    progressionHighlights.push(
      `Stage ${prog.stageNumber} (${PROGRESSION_STAGE_LABELS[prog.stage]}) · ${accountLabel} · ${timeLabel} — ${prog.explanation}`
    );
  }

  const hasSim =
    sorted.some((m) => m.isSimulated) ||
    selectedMediaItems.some((item) => item.isSimulated) ||
    (sorted.length === 0 && selectedMediaItems.length === 0 && incident.isSimulated);
  const hasReal =
    sorted.some((m) => !m.isSimulated) ||
    selectedMediaItems.some((item) => !item.isSimulated);
  const environmentLabel: GeneratedComplaintPack['environmentLabel'] =
    hasSim && hasReal
      ? 'Mixed (Simulated + real)'
      : hasReal
        ? 'Local case data'
        : 'Simulated environment';

  // Honest missing information list (never fill in invented facts)
  const missingInformation: string[] = [];
  if (sorted.length === 0) {
    missingInformation.push('No saved messages are currently selected for this complaint.');
  }
  const victimName = evidenceContext?.victimDetails?.displayName?.trim() ?? '';
  const victimContact = evidenceContext?.victimDetails?.contactInfo?.trim() ?? '';
  if (!victimName) {
    missingInformation.push('Your name / alias has not been added (optional — you may add it before sending).');
  }
  if (!victimContact) {
    missingInformation.push('Your preferred contact details have not been added (optional — add directly on the official portal).');
  }
  if (integritySummary.vaultStatus === 'not_sealed') {
    missingInformation.push('Evidence Vault has no sealed hash-chain entries yet.');
  } else if (integritySummary.vaultStatus === 'broken') {
    missingInformation.push(
      `Evidence hash chain verification failed (${verification?.reason ?? 'integrity mismatch'}).`
    );
  } else if (integritySummary.vaultStatus === 'unverified') {
    missingInformation.push('Evidence hash chain has not been verified in this session.');
  }
  if (integritySummary.receiptStatus !== 'timestamped') {
    missingInformation.push(
      'No valid server timestamp receipt is attached; earlier removal or rewriting cannot be ruled out.'
    );
  }
  const unhashedMediaCount = selectedMediaItems.filter((i) => !i.sha256).length;
  if (unhashedMediaCount > 0) {
    missingInformation.push(
      `${unhashedMediaCount} selected media ${
        unhashedMediaCount === 1 ? 'item has' : 'items have'
      } no real SHA-256 file fingerprint (placeholder or unhashed).`
    );
  }
  if (hasSim) {
    missingInformation.push(
      'Selection includes fictional demo data (SIMULATED_CAPTURE). Do not submit simulated items as real evidence.'
    );
  }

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
  if (selectedMediaItems.length > 0) {
    summaryLines.push(
      `Selected media items: ${selectedMediaItems.length} (${
        selectedMediaItems.filter((m) => Boolean(m.sha256)).length
      } with SHA-256 fingerprint).`
    );
  }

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
  if (integritySummary.vaultStatus === 'verified') {
    summaryLines.push(
      `Integrity status: Hash chain verified locally (${integritySummary.recordCount} sealed entries).`
    );
  } else if (integritySummary.vaultStatus === 'broken') {
    summaryLines.push(
      'Integrity status: Hash chain verification failed. Review Evidence before sharing.'
    );
  }
  if (hasSim) {
    summaryLines.push(
      hasReal
        ? 'Data note: This summary mixes fictional demo items with local/imported records.'
        : 'Data note: This summary uses fictional demo data (Simulated environment).'
    );
  }
  summaryLines.push(
    'Provenance note: Provenance labels record how items entered VYRA and are not proof of authenticity.'
  );
  summaryLines.push(
    'Scope note: Messages are listed separately by account. VYRA does not claim these accounts are linked or operated by the same person.'
  );
  summaryLines.push(
    'Detection note: Rule-based checks are signals only, not legal or technical proof.'
  );

  const incidentNote = evidenceContext?.victimDetails?.incidentNote?.trim() ?? '';
  const victimContactBlock = [
    victimName ? `Name / alias: ${victimName}` : '',
    victimContact ? `Contact: ${victimContact}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const timelineText =
    timelineItems.length === 0
      ? 'No messages are currently saved in this case.'
      : timelineItems
          .map(
            (item) =>
              `${item.positionLabel} | ${item.accountLabel} | Claimed: ${formatFullTime(item.claimedAt)} | Imported: ${formatFullTime(item.importedAt)}\n${item.displayText}`
          )
          .join('\n\n');

  const evidenceIndexLines =
    evidenceIndex.length === 0
      ? 'No evidence entries selected.'
      : evidenceIndex
          .map((e) => {
            const parts = [
              `${e.id} [${e.recordKind.toUpperCase()}] ${e.label}`,
              `Provenance: ${e.provenanceLabel}`,
              e.sha256 ? `SHA-256: ${e.sha256}` : '',
              e.chainRecordHash
                ? `Chain (${e.chainRecordId ?? 'sealed'}): ${e.chainRecordHash.slice(0, 16)}...`
                : 'Chain: not sealed',
              e.manipulationSummary ? `Heuristic: ${e.manipulationSummary}` : '',
            ].filter(Boolean);
            return parts.join(' | ');
          })
          .join('\n');

  const platformDraft = [
    'Subject: Report of unwanted and harassing messages',
    '',
    'Hello Trust and Safety team,',
    '',
    'I am reporting the messages listed below from the following account(s):',
    listedAccounts.length > 0 ? listedAccounts.join(', ') : '[Add account handle]',
    '',
    incidentNote ? `My summary:\n${incidentNote}\n` : '',
    'I have kept copies of these messages with their claimed timestamps and when I recorded them. Please review this report according to your safety policies and let me know what else you need.',
    '',
    'Saved timeline:',
    timelineText,
    evidenceIndex.length > 0 ? `\nEvidence index:\n${evidenceIndexLines}` : '',
    '',
    'Please reply to me through the official support channel.',
    victimContactBlock || '[Your name / contact, if you choose to add it]',
  ]
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
    .join('\n');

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
    incidentNote ||
      'The messages recorded below were saved by me on my own device for documentation.',
    hasSim
      ? hasReal
        ? 'Note: This draft mixes fictional demo data with imported/user-submitted records.'
        : 'Note: This draft currently contains fictional demo data (Simulated environment).'
      : '',
    '',
    'Chronological log:',
    timelineText,
    evidenceIndex.length > 0 ? `\nEvidence index:\n${evidenceIndexLines}` : '',
    '',
    'Submitted by:',
    victimContactBlock ||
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
    evidenceIndex,
    progressionHighlights,
    missingInformation,
    integritySummary,
    environmentLabel,
  };
}

/**
 * Generates a self-contained, readable plain-text complaint package and
 * evidence index for local download after explicit user approval.
 * Never submits anything to an external service.
 */
export function buildExportableComplaintDocument(params: {
  incidentTitle: string;
  pack: GeneratedComplaintPack;
  platformDraft: string;
  cybercrimeDraft: string;
  options: ComplaintOptions;
  generatedAt?: string;
}): string {
  const {
    incidentTitle,
    pack,
    platformDraft,
    cybercrimeDraft,
    options,
    generatedAt = new Date().toISOString(),
  } = params;

  const sanitize = (text: string) =>
    options.includeUnmaskedPrivateDetails ? text : maskPrivateDetails(text);

  const lines: string[] = [
    'VYRA — LOCAL COMPLAINT & EVIDENCE INDEX PACKAGE',
    `Case title: ${incidentTitle}`,
    `Prepared at: ${formatFullTime(generatedAt)}`,
    `Environment: ${pack.environmentLabel}`,
    'Submission status: NOT SUBMITTED. Review and submit yourself via official channels.',
    '',
    '=== SUMMARY ===',
    ...pack.summaryLines.map(sanitize),
    '',
  ];

  if (pack.progressionHighlights.length > 0) {
    lines.push(
      '=== BEHAVIOUR PATTERNS & PROGRESSION (RULE-BASED SIGNALS ONLY) ===',
      'Note: Signals are automated hints for review, not legal or technical proof.',
      ...pack.progressionHighlights.map(sanitize),
      ''
    );
  }

  lines.push(
    '=== EVIDENCE INTEGRITY SUMMARY ===',
    `Hash chain status: ${pack.integritySummary.vaultStatus}`,
    `Sealed entries: ${pack.integritySummary.recordCount}`,
    `Latest chain hash: ${pack.integritySummary.latestHash ?? 'Not sealed yet'}`,
    `Signer fingerprint: ${pack.integritySummary.signerFingerprint ?? 'Unavailable'}`,
    `Timestamp receipt: ${
      pack.integritySummary.receiptStatus === 'timestamped'
        ? `Timestamped (${pack.integritySummary.receiptServerTime ?? 'time unavailable'})`
        : 'Not yet timestamped — earlier removal or rewriting cannot be ruled out.'
    }`,
    '',
    '=== EVIDENCE INDEX ===',
    ...(pack.evidenceIndex.length === 0
      ? ['No evidence entries selected.']
      : pack.evidenceIndex.map((e) =>
          [
            `${e.id} | ${e.recordKind.toUpperCase()} | ${sanitize(e.label)}`,
            `  Provenance: ${e.provenanceLabel}`,
            `  Claimed: ${e.claimedAt ? formatFullTime(e.claimedAt) : 'N/A'} | Imported: ${formatFullTime(e.importedAt)}`,
            `  Verification: ${e.verificationLabel}`,
            e.sha256 ? `  SHA-256: ${e.sha256}` : null,
            e.dHash ? `  Perceptual dHash: ${e.dHash}` : null,
            e.chainRecordHash
              ? `  Chain record (${e.chainRecordId ?? 'sealed'}): ${e.chainRecordHash}`
              : null,
            e.manipulationSummary
              ? `  Media analysis: ${e.manipulationSummary}`
              : null,
          ]
            .filter(Boolean)
            .join('\n')
        )),
    '',
    '=== MISSING INFORMATION & LIMITATIONS ===',
    ...(pack.missingInformation.length === 0
      ? ['None noted.']
      : pack.missingInformation.map((m) => `- ${m}`)),
    '- Provenance labels are not proof of authenticity.',
    '- Image perceptual similarity and heuristic checks are not proof of manipulation or shared ownership.',
    '',
    '=== DRAFT PLATFORM COMPLAINT ===',
    sanitize(platformDraft),
    '',
    '=== DRAFT CYBERCRIME REPORT ===',
    sanitize(cybercrimeDraft),
    '',
    '=== OFFICIAL REPORTING CHANNELS (INDIA) ===',
    '- National Cybercrime Helpline: 1930',
    '- Emergency Services: 112',
    '- Official Portal: https://cybercrime.gov.in (manual OTP submission; no public third-party submission API exists)'
  );

  return lines.join('\n');
}

/**
 * Generates a structured JSON evidence index for offline review or record keeping.
 * Respects Protected View and redaction options.
 */
export function buildExportableEvidenceIndexJson(params: {
  incidentId: string;
  incidentTitle: string;
  pack: GeneratedComplaintPack;
  options: ComplaintOptions;
  generatedAt?: string;
}): string {
  const {
    incidentId,
    incidentTitle,
    pack,
    options,
    generatedAt = new Date().toISOString(),
  } = params;
  const sanitize = (text: string) =>
    options.includeUnmaskedPrivateDetails ? text : maskPrivateDetails(text);

  return JSON.stringify(
    {
      format: 'vyra-complaint-evidence-index-v1',
      generatedAt,
      submissionStatus: 'NOT_SUBMITTED',
      case: {
        id: incidentId,
        title: incidentTitle,
        environmentLabel: pack.environmentLabel,
      },
      privacyOptions: {
        hideHandles: options.hideHandles,
        includeUnmaskedPrivateDetails: options.includeUnmaskedPrivateDetails,
        includeHeldMessages: options.includeHeldMessages,
      },
      integritySummary: pack.integritySummary,
      summaryLines: pack.summaryLines.map(sanitize),
      progressionHighlights: pack.progressionHighlights.map(sanitize),
      missingInformation: pack.missingInformation,
      evidenceIndex: pack.evidenceIndex.map((entry) => ({
        ...entry,
        label: sanitize(entry.label),
      })),
      limitations: [
        'VYRA has not submitted this complaint to any external service.',
        'Provenance labels record how an item entered VYRA and are not proof of authenticity.',
        'Detection signals, progression stages, and image heuristics are leads only, not legal or technical proof.',
      ],
    },
    null,
    2
  );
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
