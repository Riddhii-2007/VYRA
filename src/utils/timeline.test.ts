import { describe, expect, it } from 'vitest';
import { DEMO_ACCOUNTS, DEMO_INCIDENTS, DEMO_MESSAGES } from '../data/demoData';
import {
  buildTimelineAxis,
  computeCaseTimeline,
  formatDurationCompact,
  positionPercent,
} from './timeline';

describe('Case timeline calculations', () => {
  const savedSet = new Set(DEMO_INCIDENTS[0]!.messageIds);
  const savedMessages = DEMO_MESSAGES.filter((m) => savedSet.has(m.id));

  it('groups messages into one lane per incoming account and keeps outgoing replies with their thread', () => {
    const timeline = computeCaseTimeline(savedMessages, DEMO_ACCOUNTS);
    expect(timeline.lanes).toHaveLength(3);
    expect(timeline.incomingAccountCount).toBe(3);

    const rohanLane = timeline.lanes.find((l) => l.id === 'acc-rohan');
    expect(rohanLane).toBeDefined();
    expect(rohanLane?.points.some((p) => p.isOutgoing)).toBe(true);
    expect(rohanLane?.incomingCount).toBe(4);
  });

  it('detects the real overnight burst from saved demo timestamps', () => {
    const timeline = computeCaseTimeline(savedMessages, DEMO_ACCOUNTS);
    expect(timeline.bursts).toHaveLength(1);
    expect(timeline.bursts[0]!.messageCount).toBe(6);
    expect(timeline.bursts[0]!.accountCount).toBe(3);
    expect(timeline.bursts[0]!.durationMinutes).toBe(13);
  });

  it('computes distinct full-span and focused-burst axes with bounded positions', () => {
    const timeline = computeCaseTimeline(savedMessages, DEMO_ACCOUNTS);
    const fullAxis = buildTimelineAxis(timeline, 'full', timeline.bursts[0]!);
    const burstAxis = buildTimelineAxis(timeline, 'burst', timeline.bursts[0]!);

    expect(fullAxis.mode).toBe('full');
    expect(burstAxis.mode).toBe('burst');
    expect(burstAxis.endMs - burstAxis.startMs).toBeLessThan(
      fullAxis.endMs - fullAxis.startMs
    );

    const burstStart = timeline.bursts[0]!.startMs;
    const burstEnd = timeline.bursts[0]!.endMs;
    const fullWidth =
      positionPercent(burstEnd, fullAxis) - positionPercent(burstStart, fullAxis);
    const focusWidth =
      positionPercent(burstEnd, burstAxis) - positionPercent(burstStart, burstAxis);

    expect(focusWidth).toBeGreaterThan(fullWidth);
    expect(focusWidth).toBeGreaterThan(70);
  });

  it('handles empty and single-message inputs cleanly', () => {
    const empty = computeCaseTimeline([], DEMO_ACCOUNTS);
    expect(empty.lanes).toHaveLength(0);
    expect(empty.bursts).toHaveLength(0);
    expect(empty.spanLabel).toBe('0m');

    const single = computeCaseTimeline([savedMessages[0]!], DEMO_ACCOUNTS);
    expect(single.lanes).toHaveLength(1);
    expect(single.bursts).toHaveLength(0);
    const axis = buildTimelineAxis(single, 'full', null);
    expect(positionPercent(Date.parse(savedMessages[0]!.claimedAt), axis)).toBe(50);
  });

  it('formats durations cleanly', () => {
    expect(formatDurationCompact(20_000)).toBe('under 1m');
    expect(formatDurationCompact(13 * 60_000)).toBe('13m');
    expect(formatDurationCompact(15 * 60 * 60_000)).toBe('15h');
    expect(formatDurationCompact(2 * 60 * 60_000 + 15 * 60_000)).toBe('2h 15m');
  });
});
