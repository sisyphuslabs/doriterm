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

/**
 * One motion style's tokens: every duration and curve, by name. A style the person picks swaps the whole set for another
 * of the same shape (same names, other values), and MOTION is derived from the set in force (motionTimings).
 */
export interface MotionTokens {
  readonly duration: Readonly<Record<DurationToken, number>>;
  readonly ease: Readonly<Record<EaseToken, string>>;
}

/** The tokens the app moves on by default. */
export const NATURAL = { duration: DURATION, ease: EASE } as const satisfies MotionTokens;

/**
 * Snappy's springs: a little stiffer than SPRING, so they settle sooner. A spring sped up keeps its shape, so each plays
 * on the curve of its Natural kin (motion.test.ts holds that within BEZIER_TOLERANCE).
 */
export const SNAPPY_SPRING = {
  screen: { response: 0.32, dampingFraction: 1 },
  sheet: { response: 0.34, dampingFraction: 0.9 },
} as const satisfies Record<keyof typeof SPRING, Spring>;

/** Every move three quarters as long as Natural's, on the same curves (each still passes B16, motion.test.ts). */
export const SNAPPY = {
  duration: {
    micro: 90,
    standard: 165,
    press: 75,
    color: 110,
    split: 180,
    handle: 110,
    card: 180,
    settle: 90,
    layout: 150,
    "spring-screen": springSettleMs(SNAPPY_SPRING.screen),
    "spring-sheet": springSettleMs(SNAPPY_SPRING.sheet),
  },
  ease: EASE,
} as const satisfies MotionTokens;

/**
 * The Animation style the person picks (Settings > Appearance). Off moves nothing: travel becomes a cross-fade, as under
 * the system's Reduce Motion, which forces it.
 */
export type MotionStyle = "snappy" | "natural" | "off";

/** The tokens each style moves on; Off keeps Natural's for the cross-fades it still plays. */
export const STYLE_TOKENS: Readonly<Record<MotionStyle, MotionTokens>> = {
  snappy: SNAPPY,
  natural: NATURAL,
  off: NATURAL,
};

let active: MotionTokens = NATURAL;

/** A duration (ms) and curve pair, as Element.animate takes them. */
export interface MotionTiming {
  readonly duration: number;
  readonly easing: string;
}

export const motionTiming = (
  duration: DurationToken,
  ease: EaseToken,
  tokens: MotionTokens = active,
): MotionTiming => ({
  duration: tokens.duration[duration],
  easing: tokens.ease[ease],
});

/** The script animations' timings, named by what moves (DESIGN.md 6), in one set of tokens. */
export const motionTimings = (tokens: MotionTokens) => {
  const timing = (duration: DurationToken, ease: EaseToken): MotionTiming => motionTiming(duration, ease, tokens);
  return {
    /** A phone screen pushed over the one under it (CSS: `.motion-push`). */
    push: timing("spring-screen", "spring-screen"),
    /** Phone Back: the screen left slides off to the trailing edge, mirroring the push it came in by. */
    back: timing("spring-screen", "spring-screen"),
    /** A panel or sheet leaving as a picture of itself: the spring it came in on, so it leaves as it arrived. */
    sheetOut: timing("spring-screen", "spring-screen"),
    /** The phone's keys panel following the soft keyboard. */
    ride: timing("card", "standard"),
    /** A split opening or a pane moving, on touch. */
    split: timing("split", "standard"),
    /** A split opening, a pane closing, zooming or moving, on desktop (#3459 U2). */
    layout: timing("layout", "layout"),
    /** The terminal grid settling after a pinch. */
    settle: timing("settle", "standard"),
    /** A pane nudging toward an edge it cannot move focus past. */
    nudge: timing("micro", "out"),
  } as const satisfies Record<string, MotionTiming>;
};

/** The script animations' timings in the tokens in force: read at the moment a motion starts, so a style change applies to the next one. */
export const MOTION = { ...motionTimings(NATURAL) };

/** Puts a token set in force for script animations (CSS follows the `--duration-*` the page sets beside it). */
export function applyMotionTokens(tokens: MotionTokens): void {
  active = tokens;
  Object.assign(MOTION, motionTimings(tokens));
}

export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/** The system asks for reduced motion, or the person picked the Off style (`data-motion="off"` on <html>). */
export const reducedMotion = (): boolean =>
  matchMedia(REDUCED_MOTION_QUERY).matches || globalThis.document?.documentElement.dataset["motion"] === "off";
