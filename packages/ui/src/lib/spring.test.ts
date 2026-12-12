import { expect, test } from "bun:test";
import {
  BEZIER_TOLERANCE,
  bezierAt,
  bezierError,
  springAt,
  springBezier,
  springLinear,
  springSettleMs,
  springTiming,
} from "./spring.ts";

const CRITICAL = { response: 0.42, dampingFraction: 1 };
const GIVE = { response: 0.45, dampingFraction: 0.9 };
const samples = (spring: typeof CRITICAL, velocity = 0): number[] =>
  Array.from({ length: 1001 }, (_, i) => springAt(spring, i / 1000, velocity));

const along = (p1: number, p2: number, t: number): number =>
  3 * p1 * t * (1 - t) ** 2 + 3 * p2 * t * t * (1 - t) + t ** 3;

/** Where a timing curve stands at `x`, by 60 halvings: the slow reference the solver is held to. */
function byHalving([x1, y1, x2, y2]: readonly number[], x: number): number {
  let [low, high] = [0, 1];
  for (let step = 0; step < 60; step++) {
    const t = (low + high) / 2;
    if (along(x1 ?? 0, x2 ?? 0, t) < x) low = t;
    else high = t;
  }
  return along(y1 ?? 0, y2 ?? 0, (low + high) / 2);
}

test("a timing curve is read where CSS reads it, steep and flat curves included", () => {
  const curves = [
    [0.29, 0.483, 0.029, 1],
    [0.161, 0.981, 0.332, 1],
    [1, 0, 0, 1],
    [0, 1, 1, 0],
    [0.42, 0, 1, 1],
    [0.99, 0.01, 0.99, 0.01],
  ] as const;
  for (const curve of curves)
    for (let i = 0; i <= 100; i++) expect(bezierAt(curve, i / 100)).toBeCloseTo(byHalving(curve, i / 100), 5);
});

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

test("a release's spring is played by a cubic-bezier within tolerance, from 0 to 1 and never back", () => {
  for (const velocity of [0, 1, 3, 10]) {
    const bezier = springBezier(CRITICAL, velocity);
    if (bezier === null) throw new Error(`no curve for velocity ${velocity}`);
    expect(bezierError(bezier, CRITICAL, velocity)).toBeLessThanOrEqual(BEZIER_TOLERANCE);
    expect(bezier.every((point) => point >= 0 && point <= 1)).toBe(true);
    expect(springTiming(CRITICAL, velocity).easing).toStartWith("cubic-bezier(");
    expect(bezierAt(bezier, 0)).toBeCloseTo(0, 5);
    expect(bezierAt(bezier, 1)).toBeCloseTo(1, 5);
  }
});

test("a flick so fast the spring passes its end keeps the spring's own linear()", () => {
  expect(springBezier(CRITICAL, 30)).toBeNull();
  expect(springTiming(CRITICAL, 30).easing).toStartWith("linear(");
});

test("the CSS timing function runs from 0 to 1 through the spring's own path", () => {
  const stops = /linear\(([^)]+)\)/.exec(springLinear(CRITICAL))?.[1]?.split(", ").map(Number) ?? [];
  expect(stops[0]).toBe(0);
  expect(stops.at(-1)).toBe(1);
  const middle = stops[Math.floor(stops.length / 2)] ?? 0;
  expect(middle).toBeCloseTo(springAt(CRITICAL, springSettleMs(CRITICAL) / 2000), 3);
});
