import { afterEach, expect, test } from "bun:test";
import { DURATION, EASE, MOTION, REDUCED_MOTION_QUERY, reducedMotion, SPRING, SPRING_BEZIER } from "./motion.ts";
import { BEZIER_TOLERANCE, bezierError, springAt, springBezier } from "./spring.ts";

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
