import { afterEach, expect, test } from "bun:test";
import {
  applyMotionTokens,
  DURATION,
  type DurationToken,
  EASE,
  type EaseToken,
  MOTION,
  type MotionStyle,
  motionTiming,
  motionTimings,
  NATURAL,
  REDUCED_MOTION_QUERY,
  reducedMotion,
  SNAPPY,
  SNAPPY_SPRING,
  SPRING,
  SPRING_BEZIER,
  STYLE_TOKENS,
} from "./motion.ts";
import { type Bezier, BEZIER_TOLERANCE, bezierAt, bezierError, springAt, springBezier } from "./spring.ts";

const tokens = await Bun.file(new URL("../styles/tokens.css", import.meta.url)).text();

const declared = (prefix: string): Record<string, string> =>
  Object.fromEntries(
    [...tokens.matchAll(new RegExp(`--${prefix}-([a-z-]+):\\s*([^;]+);`, "g"))].map(([, name, value]) => [
      name,
      value?.replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")").replace(/,\)/g, ")").trim(),
    ]),
  );

test("tokens.css declares exactly the durations motion.ts names, with the same values", () => {
  expect(declared("duration")).toEqual(Object.fromEntries(Object.entries(DURATION).map(([k, ms]) => [k, `${ms}ms`])));
});

test("tokens.css declares exactly the curves motion.ts names, with the same values", () => {
  expect(declared("ease")).toEqual({ ...EASE });
});

test("MOTION is the natural token set's timings, so another style's set derives its own the same way", () => {
  expect(motionTimings(NATURAL)).toEqual(MOTION);
  expect(MOTION.layout).toEqual({ duration: DURATION.layout, easing: EASE.layout });
});

test("Back plays the push backwards, and a leaving picture leaves on the spring it arrived on", () => {
  expect(MOTION.back).toEqual(MOTION.push);
  expect(MOTION.sheetOut).toEqual(MOTION.push);
  expect(MOTION.push).toEqual({ duration: DURATION["spring-screen"], easing: EASE["spring-screen"] });
});

test("each spring's written-out curve is the one springBezier fits, and plays the spring within tolerance", () => {
  for (const key of ["screen", "sheet"] as const) {
    expect(springBezier(SPRING[key])).toEqual(SPRING_BEZIER[key]);
    expect(bezierError(SPRING_BEZIER[key], SPRING[key])).toBeLessThanOrEqual(BEZIER_TOLERANCE);
  }
});

test("screen motion starts moving on its first frame at 60 Hz instead of holding still after the tap", () => {
  expect(springAt(SPRING.screen, 1 / 60)).toBeGreaterThan(0.01);
});

test("Snappy's springs settle sooner and play on Natural's curves within tolerance, so its spring tokens stay cubic-beziers", () => {
  for (const key of ["screen", "sheet"] as const) {
    expect(SNAPPY.duration[`spring-${key}`]).toBeLessThan(DURATION[`spring-${key}`]);
    expect(bezierError(SPRING_BEZIER[key], SNAPPY_SPRING[key])).toBeLessThanOrEqual(BEZIER_TOLERANCE);
  }
  expect(SNAPPY.ease).toEqual(EASE);
});

test("every style names every duration, and Snappy is the quicker of the two that move", () => {
  for (const style of ["snappy", "natural", "off"] as const)
    expect(Object.keys(STYLE_TOKENS[style].duration).toSorted()).toEqual(Object.keys(DURATION).toSorted());
  for (const key of Object.keys(DURATION) as DurationToken[])
    expect(STYLE_TOKENS.snappy.duration[key]).toBeLessThan(STYLE_TOKENS.natural.duration[key]);
});

test("a token set put in force retimes MOTION and motionTiming for the next motion, and Natural puts it back", () => {
  try {
    applyMotionTokens(SNAPPY);
    expect(MOTION).toEqual(motionTimings(SNAPPY));
    expect(MOTION.push.duration).toBe(SNAPPY.duration["spring-screen"]);
    expect(motionTiming("split", "enter")).toEqual({ duration: SNAPPY.duration.split, easing: EASE.enter });
  } finally {
    applyMotionTokens(NATURAL);
  }
  expect(MOTION).toEqual(motionTimings(NATURAL));
});

/**
 * Every distance the app moves something on each curve, at the duration it moves it (B16, design #3459 section 3.2). The
 * travel is what the element covers on screen: a phone screen's width for a push, a pane's way into the tab strip.
 */
const TRAVEL: readonly { ease: EaseToken; duration: DurationToken; px: number; what: string }[] = [
  { ease: "out", duration: "micro", px: 4, what: "a pane's focus nudge (pane-motion.ts)" },
  { ease: "standard", duration: "split", px: 300, what: "a split opening on touch" },
  { ease: "standard", duration: "card", px: 300, what: "the phone keys riding the keyboard" },
  { ease: "enter", duration: "standard", px: 24, what: "a small enter" },
  { ease: "enter", duration: "split", px: 300, what: "a pane arriving as a tab (tab-arrive-from.ts)" },
  { ease: "enter", duration: "card", px: 8, what: "an answer or input card arriving" },
  { ease: "layout", duration: "layout", px: 400, what: "a desktop split, close, zoom or move (U2)" },
  { ease: "spring-screen", duration: "spring-screen", px: 393, what: "a push across a phone" },
  { ease: "spring-sheet", duration: "spring-sheet", px: 852, what: "a sheet rising the height of a phone" },
];

/** The styles that move things; Off plays only cross-fades. */
const MOVING: readonly MotionStyle[] = ["natural", "snappy"];

/** Curves nothing travels on, and why they need no spacing check. */
const NO_TRAVEL: Partial<Record<EaseToken, string>> = { "in-out": "no element moves on it" };

/** A curve's four control points; anything but a cubic-bezier of four finite numbers fails, so no curve skips the gate. */
const bezierOf = (css: string): Bezier => {
  const points = /^cubic-bezier\(([^)]*)\)$/.exec(css.trim())?.[1]?.split(",").map(Number) ?? [];
  const [x1, y1, x2, y2] = points;
  if (points.length !== 4 || x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined)
    throw new Error(`not a cubic-bezier of four numbers: ${css}`);
  if (!points.every(Number.isFinite)) throw new Error(`not a cubic-bezier of four numbers: ${css}`);
  return [x1, y1, x2, y2];
};

test("a curve the spacing check cannot read fails instead of passing as linear", () => {
  expect(bezierOf("cubic-bezier(0.2, 0, 0, 1)")).toEqual([0.2, 0, 0, 1]);
  for (const css of ["linear(0, 1)", "ease-out", "cubic-bezier(0.2, 0, 1)", "cubic-bezier(0.2, x, 0, 1)"])
    expect(() => bezierOf(css)).toThrow();
});

/**
 * The motion as a display draws it: where it stands on each frame at `hz`, and the px it moves between frames. The launch
 * ratio is the first frame's step over the second's: above 1.3 the first frame jumps ahead of the motion and reads as a
 * pop. The dead tail is the share of the duration at the end that moves slower than 30 px/s (half a pixel a 60 Hz frame,
 * a quarter of a pixel a 120 Hz one): past a third the motion has visibly stopped while it still holds the screen. The
 * speed, not a per-frame step, is what the eye reads, so the same motion has the same dead tail at either rate.
 */
function spacing(ease: EaseToken, ms: number, px: number, hz: number) {
  const frames = Math.round((ms / 1000) * hz);
  const curve = bezierOf(EASE[ease]);
  const at = Array.from({ length: frames + 1 }, (_, f) => bezierAt(curve, Math.min(1, (f * 1000) / hz / ms)) * px);
  const steps = at.slice(1).map((value, f) => value - (at[f] ?? 0));
  const dead = steps.length - 1 - steps.findLastIndex((step) => Math.abs(step) >= 30 / hz);
  return {
    launchRatio: (steps[0] ?? 0) / (steps[1] ?? 1),
    deadTail: dead / frames,
    largestStep: Math.max(...steps.map(Math.abs)),
  };
}

test("every curve is checked at the distances it moves things, or says why it moves nothing", () => {
  const covered = new Set(TRAVEL.map((use) => use.ease));
  expect(Object.keys(EASE).filter((ease) => !covered.has(ease as EaseToken) && !(ease in NO_TRAVEL))).toEqual([]);
});

for (const style of MOVING)
  for (const { ease, duration, px, what } of TRAVEL) {
    const ms = STYLE_TOKENS[style].duration[duration];
    test(`${style}: --ease-${ease} over ${px} px in ${ms} ms (${what}) moves without a pop at 60 and 120 Hz (B16)`, () => {
      // B16 is defined at 60 Hz. A 120 Hz display holds the same limits: every curve meets them there with room (launch
      // 0.96 at most, dead tail 0.11 at most), and the --ease-enter before #3490 missed them there too (launch 2.1-2.2).
      for (const hz of [60, 120]) {
        const drawn = spacing(ease, ms, px, hz);
        if (px < 24) expect(drawn.largestStep).toBeLessThanOrEqual(4);
        else {
          expect(drawn.launchRatio).toBeLessThanOrEqual(1.3);
          expect(drawn.deadTail).toBeLessThanOrEqual(1 / 3);
        }
      }
    });
  }

const realMatchMedia = globalThis.matchMedia;
afterEach(() => {
  globalThis.matchMedia = realMatchMedia;
});

test("reducedMotion follows prefers-reduced-motion", () => {
  for (const reduce of [true, false]) {
    globalThis.matchMedia = (query: string) =>
      ({ matches: reduce && query === REDUCED_MOTION_QUERY }) as MediaQueryList;
    expect(reducedMotion()).toBe(reduce);
  }
});

test("reducedMotion is also on when the person picked Off, with the system's motion on", () => {
  const realDocument = globalThis.document;
  globalThis.matchMedia = () => ({ matches: false }) as MediaQueryList;
  try {
    for (const [motion, reduced] of [
      ["off", true],
      ["snappy", false],
      [undefined, false],
    ] as const) {
      const dataset: Record<string, string> = motion === undefined ? {} : { motion };
      Object.assign(globalThis, { document: { documentElement: { dataset } } });
      expect(reducedMotion()).toBe(reduced);
    }
  } finally {
    Object.assign(globalThis, { document: realDocument });
  }
});
