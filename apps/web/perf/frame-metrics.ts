import type { ProbeRecord } from "./probe.ts";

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

const median = (values: readonly number[]): number => {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

/**
 * Missed frames at `hz`: each interval longer than the page's own steady cadence counts the display slots it skipped.
 * A headless browser paints at 60 Hz, so at 120 Hz the steady 16.7 ms interval is the baseline (2 slots) and only what
 * runs past it counts: a 33 ms frame misses 1 frame at 60 Hz and 2 at 120 Hz.
 */
export function missedFrames(intervals: readonly number[], hz: 60 | 120): number {
  const period = PERIOD[hz];
  const steady = Math.max(1, Math.round(median(intervals) / period));
  return intervals.reduce((sum, interval) => sum + Math.max(0, Math.round(interval / period) - steady), 0);
}

/** The probe's record reduced to frame metrics; long frames come from LoAF where the engine has it, else intervals. */
export function frameMetrics(record: ProbeRecord): FrameMetrics {
  const intervals = record.frames.slice(1).map((stamp, at) => stamp - (record.frames[at] ?? stamp));
  const worst = new Map<number, number>();
  for (const { interaction, duration } of record.events) {
    if (interaction > 0) worst.set(interaction, Math.max(worst.get(interaction) ?? 0, duration));
  }
  return {
    frames: record.frames.length,
    worstFrameMs: Math.max(0, ...intervals),
    missed60: missedFrames(intervals, 60),
    missed120: missedFrames(intervals, 120),
    longFrames:
      record.longFrames.length > 0
        ? record.longFrames.length
        : intervals.filter((interval) => interval > LONG_FRAME_MS).length,
    inpMs: worst.size === 0 ? null : Math.max(...worst.values()),
  };
}
