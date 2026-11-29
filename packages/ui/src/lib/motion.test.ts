import { afterEach, expect, test } from "bun:test";
import { DURATION, EASE, MOTION, REDUCED_MOTION_QUERY, reducedMotion } from "./motion.ts";

const tokens = await Bun.file(new URL("../styles/tokens.css", import.meta.url)).text();

const declared = (prefix: string): Record<string, string> =>
  Object.fromEntries(
    [...tokens.matchAll(new RegExp(`--${prefix}-([a-z-]+):\\s*([^;]+);`, "g"))].map(([, name, value]) => [
      name,
      value?.trim(),
    ]),
  );

test("tokens.css declares exactly the durations motion.ts names, with the same values", () => {
  expect(declared("duration")).toEqual(Object.fromEntries(Object.entries(DURATION).map(([k, ms]) => [k, `${ms}ms`])));
});

test("tokens.css declares exactly the curves motion.ts names, with the same values", () => {
  expect(declared("ease")).toEqual({ ...EASE });
});

test("Back plays the push backwards: the same duration on the same curve", () => {
  expect(MOTION.back).toEqual({ duration: DURATION.push, easing: EASE.standard });
});

const at = (a = 0, b = 0, t: number): number => 3 * a * t * (1 - t) ** 2 + 3 * b * t ** 2 * (1 - t) + t ** 3;

const progressAt = (curve: string, time: number): number => {
  const [x1, y1, x2, y2] = (/\(([^)]+)\)/.exec(curve)?.[1] ?? "").split(",").map(Number);
  let [low, high] = [0, 1];
  for (let step = 0; step < 40; step++) {
    const mid = (low + high) / 2;
    if (at(x1, x2, mid) < time) low = mid;
    else high = mid;
  }
  return at(y1, y2, low);
};

test("a leave starts moving on its first frame at 60 Hz instead of holding still after the tap", () => {
  const firstFrame = 1000 / 60 / MOTION.sheetOut.duration;
  expect(MOTION.sheetOut.easing).toBe(EASE.exit);
  expect(progressAt(EASE.exit, firstFrame)).toBeGreaterThan(0.01);
  expect(progressAt(EASE.exit, 1)).toBeCloseTo(1);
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
