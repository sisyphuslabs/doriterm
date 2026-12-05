import { afterEach, expect, test } from "bun:test";
import { DURATION, EASE, MOTION, REDUCED_MOTION_QUERY, reducedMotion, SPRING, SPRING_BEZIER } from "./motion.ts";
import { BEZIER_TOLERANCE, type Bezier, bezierAt, bezierError, springAt, springBezier } from "./spring.ts";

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

const FRAME_MS = 1000 / 60;
const bezierOf = (easing: string): Bezier => {
  const [x1 = 0, y1 = 0, x2 = 1, y2 = 1] = /cubic-bezier\(([^)]+)\)/.exec(easing)?.[1]?.split(",").map(Number) ?? [];
  return [x1, y1, x2, y2];
};

// B16 (#3459): a move of 24 px or more does not pop (its first 60 Hz frame covers at most 1.3x the second) and does not
// crawl (frames moving under half a pixel stay within a third of the move).
test("every curve, at the durations that carry travel, starts without a pop at 60 Hz", () => {
  for (const [name, easing] of Object.entries(EASE)) {
    for (const ms of [DURATION.standard, DURATION.card]) {
      const at = (frame: number): number => bezierAt(bezierOf(easing), Math.min(1, (frame * FRAME_MS) / ms));
      expect({ name, ms, launch: at(1) / (at(2) - at(1)) <= 1.3 }).toEqual({ name, ms, launch: true });
    }
  }
});

test("an entering card's last frames still move it, at 24 px of travel", () => {
  const frames = Math.round(DURATION.card / FRAME_MS);
  const px = (frame: number): number =>
    24 * bezierAt(bezierOf(EASE.enter), Math.min(1, (frame * FRAME_MS) / DURATION.card));
  let dead = 0;
  while (dead < frames && px(frames - dead) - px(frames - dead - 1) < 0.5) dead += 1;
  expect(dead).toBeLessThanOrEqual(frames / 3);
});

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
