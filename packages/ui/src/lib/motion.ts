import { type Bezier, bezierCss, type Spring, springSettleMs } from "./spring.ts";

/**
 * Screen-level motion runs on springs, as iOS does (#3032): screens, Back and the sidebar critically damped, sheets with
 * a hair of give. Gestures hand them the finger's velocity (springTiming's second argument).
 */
export const SPRING = {
  screen: { response: 0.42, dampingFraction: 1 },
  sheet: { response: 0.45, dampingFraction: 0.9 },
} as const satisfies Record<string, Spring>;

/**
 * The springs at rest as the cubic-beziers that play them (springBezier, within BEZIER_TOLERANCE; motion.test.ts holds
 * them to it), written out so the page does not fit them as it starts. A cubic-bezier is what WebKit hands to Core
 * Animation: under a linear() curve an iPhone played every push, Back and sheet on the page's main thread (#3088).
 */
export const SPRING_BEZIER = {
  screen: [0.29, 0.483, 0.029, 1],
  sheet: [0.347, 0.59, 0.028, 1],
} as const satisfies Record<keyof typeof SPRING, Bezier>;

const SCREEN = { duration: springSettleMs(SPRING.screen), easing: bezierCss(SPRING_BEZIER.screen) };
const SHEET = { duration: springSettleMs(SPRING.sheet), easing: bezierCss(SPRING_BEZIER.sheet) };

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
  split: 240,
  handle: 150,
  card: 240,
  settle: 120,
  /** A desktop split, close, zoom or pane move (ticket U2 of #3459; nothing plays it yet). */
  layout: 200,
  "spring-screen": SCREEN.duration,
  "spring-sheet": SHEET.duration,
} as const satisfies Record<string, number>;

export const EASE = {
  out: "cubic-bezier(0.23, 1, 0.32, 1)",
  "in-out": "cubic-bezier(0.77, 0, 0.175, 1)",
  standard: "cubic-bezier(0.2, 0, 0, 1)",
  /** Decelerates without a pop: the first 60 Hz frame moves no more than the second, and no long crawl at the end. */
  enter: "cubic-bezier(0.15, 0.4, 0.2, 1)",
  layout: "cubic-bezier(0.22, 0.61, 0.12, 1)",
  "spring-screen": SCREEN.easing,
  "spring-sheet": SHEET.easing,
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
  push: motionTiming("spring-screen", "spring-screen"),
  /** Phone Back: the screen left slides off to the trailing edge, mirroring the push it came in by. */
  back: motionTiming("spring-screen", "spring-screen"),
  /** A panel or sheet leaving as a picture of itself: the spring it came in on, so it leaves as it arrived. */
  sheetOut: motionTiming("spring-screen", "spring-screen"),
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
