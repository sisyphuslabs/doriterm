/**
 * The one motion system (DESIGN.md 6). tokens.css declares the same durations and curves as `--duration-*` and
 * `--ease-*` for CSS; motion.test.ts holds the two equal both ways, so a script animation and a CSS transition of the
 * same kind cannot drift apart.
 */
export const DURATION = {
  micro: 120,
  standard: 220,
  press: 100,
  color: 150,
  push: 320,
  "sheet-in": 320,
  "sheet-out": 200,
  split: 240,
  handle: 150,
  card: 240,
  settle: 120,
} as const satisfies Record<string, number>;

export const EASE = {
  out: "cubic-bezier(0.23, 1, 0.32, 1)",
  "in-out": "cubic-bezier(0.77, 0, 0.175, 1)",
  standard: "cubic-bezier(0.2, 0, 0, 1)",
  exit: "cubic-bezier(0.4, 0, 1, 1)",
  enter: "cubic-bezier(0.05, 0.7, 0.1, 1)",
} as const satisfies Record<string, string>;

export type DurationToken = keyof typeof DURATION;
export type EaseToken = keyof typeof EASE;

/** A duration (ms) and curve pair, as Element.animate takes them. */
export interface MotionTiming {
  readonly duration: number;
  readonly easing: string;
}

export const motionTiming = (duration: DurationToken, ease: EaseToken): MotionTiming => ({
  duration: DURATION[duration],
  easing: EASE[ease],
});

/** The script animations' timings, named by what moves (DESIGN.md 6). */
export const MOTION = {
  /** A phone screen pushed over the one under it (CSS: `.motion-push`). */
  push: motionTiming("push", "standard"),
  /** Phone Back: the screen left slides off to the trailing edge, mirroring the push it came in by. */
  back: motionTiming("push", "standard"),
  /** A panel or sheet leaving as a picture of itself. */
  sheetOut: motionTiming("sheet-out", "exit"),
  /** The phone's keys panel following the soft keyboard. */
  ride: motionTiming("card", "standard"),
  /** A split opening or a pane moving, on touch. */
  split: motionTiming("split", "standard"),
  /** The terminal grid settling after a pinch. */
  settle: motionTiming("settle", "standard"),
  /** A pane nudging toward an edge it cannot move focus past. */
  nudge: motionTiming("micro", "out"),
} as const satisfies Record<string, MotionTiming>;

export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

export const reducedMotion = (): boolean => matchMedia(REDUCED_MOTION_QUERY).matches;
