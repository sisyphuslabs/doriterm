import { expect, test } from "bun:test";
import { springAt, springLinear, springSettleMs } from "./spring.ts";

const CRITICAL = { response: 0.42, dampingFraction: 1 };
const GIVE = { response: 0.45, dampingFraction: 0.9 };
const samples = (spring: typeof CRITICAL, velocity = 0): number[] =>
  Array.from({ length: 1001 }, (_, i) => springAt(spring, i / 1000, velocity));

test("a spring starts at 0 and comes to rest at 1", () => {
  for (const spring of [CRITICAL, GIVE]) {
    expect(springAt(spring, 0)).toBeCloseTo(0, 10);
    expect(springAt(spring, springSettleMs(spring) / 1000)).toBeCloseTo(1, 2);
  }
});

test("a critically damped spring never passes its end and never turns back", () => {
  const path = samples(CRITICAL);
  expect(Math.max(...path)).toBeLessThanOrEqual(1);
  for (let i = 1; i < path.length; i++) expect(path[i] ?? 0).toBeGreaterThanOrEqual(path[i - 1] ?? 0);
});

test("the sheet spring gives by under half a percent of its travel", () => {
  expect(Math.max(...samples(GIVE)) - 1).toBeLessThan(0.005);
});

test("a release carries the finger's speed: the motion starts faster and rests sooner", () => {
  expect(springAt(CRITICAL, 0.016, 4)).toBeGreaterThan(springAt(CRITICAL, 0.016) * 2);
  expect(springSettleMs(CRITICAL, 4)).toBeLessThan(springSettleMs(CRITICAL));
});

test("the CSS timing function runs from 0 to 1 through the spring's own path", () => {
  const stops = /linear\(([^)]+)\)/.exec(springLinear(CRITICAL))?.[1]?.split(", ").map(Number) ?? [];
  expect(stops[0]).toBe(0);
  expect(stops.at(-1)).toBe(1);
  const middle = stops[Math.floor(stops.length / 2)] ?? 0;
  expect(middle).toBeCloseTo(springAt(CRITICAL, springSettleMs(CRITICAL) / 2000), 3);
});
