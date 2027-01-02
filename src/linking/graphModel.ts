import type { MessageDetectionResult } from '../detection/types';
import type { Account, Incident, MediaItem, Message } from '../types/domain';
import { formatShortTime } from '../utils/format';
import type { AccountLink, LinkReason, LinkStrength } from './types';

export type GraphNodeKind = 'account' | 'message' | 'media';

export interface GraphNode {
  id: string;
  kind: GraphNodeKind;
  label: string;
  sublabel: string;
  isSimulated: boolean;
  isHeld: boolean;
  hasLead: boolean;
  position: [number, number, number];
}

export type StructuralEdgeStyle = 'account_message' | 'message_media';

export interface StructuralEdge {
  id: string;
  kind: 'structural';
  style: StructuralEdgeStyle;
  sourceId: string;
  targetId: string;
  label: string;
}

export interface LeadEdge {
  id: string;
  kind: 'lead';
  linkId: string;
  sourceId: string;
  targetId: string;
  strength: LinkStrength;
  isSimulated: boolean;
  hasOnlySimulatedImage: boolean;
  reasons: LinkReason[];
  messageIds: string[];
  mediaIds: string[];
  accountIds: [string, string];
  earliestEvidenceAt: string | null;
  earliestEvidenceMs: number;
  label: string;
}

export interface AttackGraphModel {
  nodes: GraphNode[];
  structuralEdges: StructuralEdge[];
  leadEdges: LeadEdge[];
  accountCount: number;
  messageCount: number;
  mediaCount: number;
}

function formatNodeMessageLabel(indexOneBased: number, claimedAt: string): string {
  return `Message ${indexOneBased}, ${formatShortTime(claimedAt)}`;
}

function safeMediaFileName(raw: string | null | undefined): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  return trimmed.length > 0 ? trimmed : 'Unnamed image';
}

/**
 * Builds the Attack Graph model strictly from saved Case data and the output
 * of `computeAccountLinks`. Every saved account, message, and image appears
 * even when it has no lead, and ZERO lead edges are ever invented.
 */
export function buildAttackGraphModel(
  incident: Incident,
  accounts: Account[],
  allMessages: Message[],
  media: MediaItem[],
  accountLinks: AccountLink[],
  detectionResults: Map<string, MessageDetectionResult>,
  releasedMessageIds: Set<string>
): AttackGraphModel {
  const savedSet = new Set(incident.messageIds);
  const savedMessages = allMessages
    .filter((m) => savedSet.has(m.id))
    .sort(
      (a, b) =>
        new Date(a.claimedAt).getTime() - new Date(b.claimedAt).getTime()
    );

  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const mediaById = new Map(media.map((m) => [m.id, m]));
  const messageById = new Map(savedMessages.map((m) => [m.id, m]));

  // Include every incoming account in saved messages + any accountIds listed on the incident
  const accountIdSet = new Set<string>();
  for (const msg of savedMessages) {
    if (msg.direction === 'incoming') {
      accountIdSet.add(msg.accountId);
    }
  }
  const accountIds = Array.from(accountIdSet).sort();

  // Include every media item referenced by saved messages or the incident
  const mediaIdSet = new Set<string>();
  for (const msg of savedMessages) {
    for (const mid of msg.mediaIds) {
      mediaIdSet.add(mid);
    }
  }
  for (const mid of incident.mediaIds) {
    if (mediaById.has(mid)) {
      mediaIdSet.add(mid);
    }
  }
  const mediaIds = Array.from(mediaIdSet).sort();

  const leadAccountIds = new Set<string>();
  const leadMessageIds = new Set<string>();
  const leadMediaIds = new Set<string>();
  for (const link of accountLinks) {
    leadAccountIds.add(link.accountIds[0]);
    leadAccountIds.add(link.accountIds[1]);
    for (const mid of link.messageIds) {
      leadMessageIds.add(mid);
    }
    for (const imgId of link.mediaIds) {
      leadMediaIds.add(imgId);
    }
  }

  const nodes: GraphNode[] = [];

  // Place account nodes evenly on an outer circle (y = 1.4)
  const accountRadius = Math.max(2.8, accountIds.length * 0.85);
  const accountIndex = new Map<string, number>();
  accountIds.forEach((accId, idx) => {
    accountIndex.set(accId, idx);
    const angle = (idx / Math.max(1, accountIds.length)) * Math.PI * 2 - Math.PI / 2;
    const acc = accountById.get(accId);
    nodes.push({
      id: `acc:${accId}`,
      kind: 'account',
      label: acc ? acc.displayName : accId,
      sublabel: acc ? acc.handle : accId,
      isSimulated: acc?.isSimulated ?? true,
      isHeld: false,
      hasLead: leadAccountIds.has(accId),
      position: [
        Math.cos(angle) * accountRadius,
        1.45,
        Math.sin(angle) * accountRadius,
      ],
    });
  });

  // Place saved message nodes in a middle chronological ring (y = -0.1)
  const heldMediaIds = new Set<string>();
  const messageRadius = Math.max(2.2, savedMessages.length * 0.34);
  savedMessages.forEach((msg, idx) => {
    const angle =
      (idx / Math.max(1, savedMessages.length)) * Math.PI * 2 - Math.PI / 2;
    const detection = detectionResults.get(msg.id);
    const isHeld =
      detection?.action === 'hold' && !releasedMessageIds.has(msg.id);
    if (isHeld) {
      // Fail closed: mask media filenames whenever any referencing saved message is held.
      for (const mid of msg.mediaIds) {
        heldMediaIds.add(mid);
      }
    }
    nodes.push({
      id: `msg:${msg.id}`,
      kind: 'message',
      label: formatNodeMessageLabel(idx + 1, msg.claimedAt),
      // Never put held message text or raw message content into graph node labels
      sublabel: isHeld
        ? 'Held in Protected View'
        : msg.direction === 'outgoing'
          ? 'My reply'
          : accountById.get(msg.accountId)?.handle ?? msg.accountId,
      isSimulated: msg.isSimulated,
      isHeld,
      hasLead: leadMessageIds.has(msg.id),
      position: [
        Math.cos(angle) * messageRadius,
        -0.05 + (idx % 2 === 0 ? 0.15 : -0.15),
        Math.sin(angle) * messageRadius,
      ],
    });
  });

  // Place media nodes on a lower inner ring (y = -1.75)
  const mediaRadius = Math.max(1.2, mediaIds.length * 0.7);
  mediaIds.forEach((mediaId, idx) => {
    const angle = (idx / Math.max(1, mediaIds.length)) * Math.PI * 2;
    const item = mediaById.get(mediaId);
    const isHeld = heldMediaIds.has(mediaId);
    nodes.push({
      id: `med:${mediaId}`,
      kind: 'media',
      label: isHeld
        ? 'Held image (Protected View)'
        : item
          ? safeMediaFileName(item.fileName)
          : mediaId,
      sublabel: isHeld
        ? item?.isSimulated
          ? 'Image placeholder (Simulated) · filename hidden in Protected View'
          : 'Attached image · filename hidden in Protected View'
        : item?.isSimulated
          ? 'Image placeholder (Simulated)'
          : 'Attached image',
      isSimulated: item?.isSimulated ?? true,
      isHeld,
      hasLead: leadMediaIds.has(mediaId),
      position: [
        mediaIds.length === 1 ? 0 : Math.cos(angle) * mediaRadius,
        -1.65,
        mediaIds.length === 1 ? 0 : Math.sin(angle) * mediaRadius,
      ],
    });
  });

  // Structural edges: strictly "account sent message" and "message has image"
  const structuralEdges: StructuralEdge[] = [];
  for (const msg of savedMessages) {
    if (accountIdSet.has(msg.accountId)) {
      structuralEdges.push({
        id: `struct-acc-msg-${msg.accountId}-${msg.id}`,
        kind: 'structural',
        style: 'account_message',
        sourceId: `acc:${msg.accountId}`,
        targetId: `msg:${msg.id}`,
        label: 'Account sent this message',
      });
    }
    for (const mediaId of msg.mediaIds) {
      if (mediaIdSet.has(mediaId)) {
        structuralEdges.push({
          id: `struct-msg-med-${msg.id}-${mediaId}`,
          kind: 'structural',
          style: 'message_media',
          sourceId: `msg:${msg.id}`,
          targetId: `med:${mediaId}`,
          label: 'Message has this image',
        });
      }
    }
  }

  // Lead edges: strictly 1:1 from `computeAccountLinks`, ordered by earliest evidence time
  const leadEdges: LeadEdge[] = accountLinks
    .filter(
      (link) =>
        accountIdSet.has(link.accountIds[0]) &&
        accountIdSet.has(link.accountIds[1])
    )
    .map((link) => {
      const timestamps = link.messageIds
        .map((mid) => messageById.get(mid)?.claimedAt)
        .filter((ts): ts is string => Boolean(ts))
        .sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
      const earliestEvidenceAt = timestamps[0] ?? null;
      const earliestEvidenceMs = earliestEvidenceAt
        ? new Date(earliestEvidenceAt).getTime()
        : Number.MAX_SAFE_INTEGER;
      const accA = accountById.get(link.accountIds[0]);
      const accB = accountById.get(link.accountIds[1]);
      const labelA = accA?.handle ?? link.accountIds[0];
      const labelB = accB?.handle ?? link.accountIds[1];

      return {
        id: `lead:${link.id}`,
        kind: 'lead' as const,
        linkId: link.id,
        sourceId: `acc:${link.accountIds[0]}`,
        targetId: `acc:${link.accountIds[1]}`,
        strength: link.strength,
        isSimulated: link.isSimulated,
        hasOnlySimulatedImage: link.hasOnlySimulatedImage,
        reasons: link.reasons,
        messageIds: link.messageIds,
        mediaIds: link.mediaIds,
        accountIds: link.accountIds,
        earliestEvidenceAt,
        earliestEvidenceMs,
        label: `${labelA} and ${labelB}`,
      };
    })
    .sort((a, b) => a.earliestEvidenceMs - b.earliestEvidenceMs);

  return {
    nodes,
    structuralEdges,
    leadEdges,
    accountCount: accountIds.length,
    messageCount: savedMessages.length,
    mediaCount: mediaIds.length,
  };
}
