import type { Account, Message } from '../types/domain';

export const DEFAULT_BURST_GAP_MS = 25 * 60 * 1000;
const MIN_BURST_SIZE = 3;

export interface TimelinePoint {
  message: Message;
  timeMs: number;
  laneId: string;
  isOutgoing: boolean;
  hasMedia: boolean;
  burstId: string | null;
}

export interface TimelineLane {
  id: string;
  account: Account;
  points: TimelinePoint[];
  incomingCount: number;
}

export interface TimelineBurst {
  id: string;
  startMs: number;
  endMs: number;
  durationMinutes: number;
  messageIds: string[];
  accountCount: number;
  messageCount: number;
}

export interface TimelineAxis {
  mode: 'full' | 'burst';
  startMs: number;
  endMs: number;
  ticks: Array<{ percent: number; timeMs: number }>;
}

export interface ComputedTimeline {
  sortedMessages: Message[];
  lanes: TimelineLane[];
  bursts: TimelineBurst[];
  minMs: number;
  maxMs: number;
  spanLabel: string;
  incomingAccountCount: number;
}

export function formatDurationCompact(ms: number): string {
  const totalMinutes = Math.max(0, Math.round(ms / 60000));
  if (totalMinutes < 1) {
    return 'under 1m';
  }
  if (totalMinutes < 60) {
    return `${totalMinutes}m`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours < 24) {
    return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours === 0 ? `${days}d` : `${days}d ${remHours}h`;
}

export function detectMessageBursts(
  sortedMessages: Message[],
  maxGapMs: number = DEFAULT_BURST_GAP_MS
): TimelineBurst[] {
  if (sortedMessages.length < MIN_BURST_SIZE) {
    return [];
  }

  const bursts: TimelineBurst[] = [];
  let cluster: Message[] = [sortedMessages[0]!];

  const flushCluster = () => {
    if (cluster.length < MIN_BURST_SIZE) {
      return;
    }
    const startMs = Date.parse(cluster[0]!.claimedAt);
    const endMs = Date.parse(cluster[cluster.length - 1]!.claimedAt);
    const durationMinutes = Math.max(1, Math.round((endMs - startMs) / 60000));
    const accountIds = new Set(
      cluster
        .filter((m) => m.direction === 'incoming')
        .map((m) => m.accountId)
    );
    bursts.push({
      id: `burst-${bursts.length + 1}`,
      startMs,
      endMs,
      durationMinutes,
      messageIds: cluster.map((m) => m.id),
      accountCount: accountIds.size || new Set(cluster.map((m) => m.accountId)).size,
      messageCount: cluster.length,
    });
  };

  for (let i = 1; i < sortedMessages.length; i++) {
    const prev = sortedMessages[i - 1]!;
    const curr = sortedMessages[i]!;
    const gap = Date.parse(curr.claimedAt) - Date.parse(prev.claimedAt);
    if (gap <= maxGapMs) {
      cluster.push(curr);
    } else {
      flushCluster();
      cluster = [curr];
    }
  }
  flushCluster();

  return bursts;
}

export function computeCaseTimeline(
  messages: Message[],
  accounts: Account[]
): ComputedTimeline {
  const accountById = new Map(accounts.map((acc) => [acc.id, acc]));
  const sortedMessages = [...messages]
    .filter((m) => !Number.isNaN(Date.parse(m.claimedAt)))
    .sort((a, b) => Date.parse(a.claimedAt) - Date.parse(b.claimedAt));

  if (sortedMessages.length === 0) {
    return {
      sortedMessages: [],
      lanes: [],
      bursts: [],
      minMs: 0,
      maxMs: 0,
      spanLabel: '0m',
      incomingAccountCount: 0,
    };
  }

  const bursts = detectMessageBursts(sortedMessages);
  const burstIdByMessageId = new Map<string, string>();
  for (const burst of bursts) {
    for (const id of burst.messageIds) {
      burstIdByMessageId.set(id, burst.id);
    }
  }

  // Group threads to one account lane each so outgoing replies stay with their thread
  const primaryAccountByThread = new Map<string, string>();
  for (const msg of sortedMessages) {
    if (msg.direction === 'incoming' && !primaryAccountByThread.has(msg.threadId)) {
      primaryAccountByThread.set(msg.threadId, msg.accountId);
    }
  }
  for (const msg of sortedMessages) {
    if (!primaryAccountByThread.has(msg.threadId)) {
      primaryAccountByThread.set(msg.threadId, msg.accountId);
    }
  }

  const laneMap = new Map<string, TimelineLane>();
  const incomingAccountIds = new Set<string>();

  for (const msg of sortedMessages) {
    const laneAccountId = primaryAccountByThread.get(msg.threadId) ?? msg.accountId;
    const account = accountById.get(laneAccountId);
    if (!account) {
      continue;
    }

    if (msg.direction === 'incoming') {
      incomingAccountIds.add(msg.accountId);
    }

    const point: TimelinePoint = {
      message: msg,
      timeMs: Date.parse(msg.claimedAt),
      laneId: laneAccountId,
      isOutgoing: msg.direction === 'outgoing',
      hasMedia: msg.mediaIds.length > 0,
      burstId: burstIdByMessageId.get(msg.id) ?? null,
    };

    const existing = laneMap.get(laneAccountId);
    if (existing) {
      existing.points.push(point);
      if (msg.direction === 'incoming') {
        existing.incomingCount += 1;
      }
    } else {
      laneMap.set(laneAccountId, {
        id: laneAccountId,
        account,
        points: [point],
        incomingCount: msg.direction === 'incoming' ? 1 : 0,
      });
    }
  }

  const minMs = Date.parse(sortedMessages[0]!.claimedAt);
  const maxMs = Date.parse(sortedMessages[sortedMessages.length - 1]!.claimedAt);

  return {
    sortedMessages,
    lanes: Array.from(laneMap.values()),
    bursts,
    minMs,
    maxMs,
    spanLabel: formatDurationCompact(maxMs - minMs),
    incomingAccountCount: incomingAccountIds.size,
  };
}

export function buildTimelineAxis(
  timeline: ComputedTimeline,
  mode: 'full' | 'burst',
  activeBurst: TimelineBurst | null
): TimelineAxis {
  const isBurstMode = mode === 'burst' && activeBurst !== null;
  const rawStart = isBurstMode ? activeBurst.startMs : timeline.minMs;
  const rawEnd = isBurstMode ? activeBurst.endMs : timeline.maxMs;
  const rawSpan = rawEnd - rawStart;

  // Give edge markers small horizontal breathing room so nothing clips
  const pad = rawSpan > 0 ? rawSpan * (isBurstMode ? 0.08 : 0.04) : 60 * 60 * 1000;
  const startMs = rawStart - pad;
  const endMs = rawEnd + pad;

  const tickCount = isBurstMode ? 4 : 4;
  const ticks: Array<{ percent: number; timeMs: number }> = [];
  for (let i = 0; i <= tickCount; i++) {
    const ratio = i / tickCount;
    ticks.push({
      percent: ratio * 100,
      timeMs: rawStart + rawSpan * ratio,
    });
  }

  // Remap tick positions to padded axis range
  const mappedTicks = ticks.map((tick) => ({
    percent: positionPercent(tick.timeMs, { mode, startMs, endMs, ticks: [] }),
    timeMs: tick.timeMs,
  }));

  return {
    mode: isBurstMode ? 'burst' : 'full',
    startMs,
    endMs,
    ticks: rawSpan > 0 ? mappedTicks : [{ percent: 50, timeMs: rawStart }],
  };
}

export function positionPercent(timeMs: number, axis: TimelineAxis): number {
  const span = axis.endMs - axis.startMs;
  if (span <= 0) {
    return 50;
  }
  const pct = ((timeMs - axis.startMs) / span) * 100;
  return Math.max(0, Math.min(100, pct));
}
