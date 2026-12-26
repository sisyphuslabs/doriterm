import type { ProbeRecord, SlowEvent } from "./probe.ts";

/** A display's frame period at 60 and 120 Hz, in ms. */
const PERIOD = { 60: 1000 / 60, 120: 1000 / 120 } as const;
/** A frame slower than this is a long animation frame (the LoAF threshold). */
const LONG_FRAME_MS = 50;

/** What a person would see go wrong in the frames of one interaction, and how slow its slowest input answered. */
export interface FrameMetrics {
  readonly frames: number;
  readonly worstFrameMs: number;
  readonly missed60: number;
  readonly missed120: number;
  readonly longFrames: number;
  /** The slowest interaction's event duration (INP over this interaction), or null when no event reached 16 ms. */
  readonly inpMs: number | null;
}

/** The rate the measured page itself paints at: headless Chromium and WebKit run a 60 Hz frame clock. */
export const DISPLAY_HZ = 60;

/**
 * Missed frames at `hz`: each interval counts the `hz` display slots it spans past the one frame the page's own display
 * gives it. The cadence is the display's (`displayHz`), never the interaction's, so sustained jank counts in full: a
 * 33 ms frame misses 1 frame at 60 Hz and 2 at 120 Hz (a 60 Hz page's every frame already spans 2 slots there), and a
 * fling that drops every frame to 58 ms misses 2 per frame at 60 Hz.
 */
export function missedFrames(intervals: readonly number[], hz: 60 | 120, displayHz = DISPLAY_HZ): number {
  const period = PERIOD[hz];
  const steady = Math.max(1, Math.round(1000 / displayHz / period));
  return intervals.reduce((sum, interval) => sum + Math.max(0, Math.round(interval / period) - steady), 0);
}

/** On a tie, keep the first interaction seen, then its first longest event. */
export function inpEvent(events: readonly SlowEvent[]): SlowEvent | undefined {
  const longest = new Map<number, SlowEvent>();
  for (const event of events) {
    if (event.interaction <= 0) continue;
    const previous = longest.get(event.interaction);
    if (previous === undefined || event.duration > previous.duration) longest.set(event.interaction, event);
  }
  let winner: SlowEvent | undefined;
  for (const event of longest.values()) {
    if (winner === undefined || event.duration > winner.duration) winner = event;
  }
  return winner;
}

/**
 * The probe's record reduced to frame metrics. Long frames come from LoAF on an engine that has it (an empty list there
 * is 0 long frames), and from frame intervals over 50 ms only on an engine without it (`longFrames` null).
 */
export function frameMetrics(record: ProbeRecord): FrameMetrics {
  const intervals = record.frames.slice(1).map((stamp, at) => stamp - (record.frames[at] ?? stamp));
  return {
    frames: record.frames.length,
    worstFrameMs: Math.max(0, ...intervals),
    missed60: missedFrames(intervals, 60),
    missed120: missedFrames(intervals, 120),
    longFrames:
      record.longFrames === null
        ? intervals.filter((interval) => interval > LONG_FRAME_MS).length
        : record.longFrames.length,
    inpMs: inpEvent(record.events)?.duration ?? null,
  };
}
