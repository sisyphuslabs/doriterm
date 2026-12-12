/**
 * Springs as iOS describes them (SwiftUI `spring(response:dampingFraction:)`): `response` is the period of the undamped
 * oscillation in seconds, `dampingFraction` 1 is critically damped (no overshoot) and below 1 bounces. A motion runs
 * from 0 to 1; `velocity` is the speed it starts with, in travels per second, so a release carries the finger's speed.
 */
export interface Spring {
  readonly response: number;
  readonly dampingFraction: number;
}

/** Where a spring motion stands (0 to 1, past 1 on overshoot) `t` seconds in, starting at 0 with `velocity`. */
export function springAt({ response, dampingFraction: zeta }: Spring, t: number, velocity = 0): number {
  const omega = (2 * Math.PI) / response;
  if (zeta >= 1) return 1 + (-1 + (velocity - omega) * t) * Math.exp(-omega * t);
  const damped = omega * Math.sqrt(1 - zeta * zeta);
  const decay = Math.exp(-zeta * omega * t);
  return 1 + decay * (-Math.cos(damped * t) + ((velocity - zeta * omega) / damped) * Math.sin(damped * t));
}

/** Within this much of the end, a spring has come to rest (a thousandth of the travel: under a pixel on any screen). */
const AT_REST = 0.001;
const STEP = 1 / 1000;

/** How long the spring takes to come to rest, in ms: the last moment it stands further than AT_REST from the end. */
export function springSettleMs(spring: Spring, velocity = 0): number {
  let last = 0;
  for (let t = 0; t <= 4; t += STEP) if (Math.abs(springAt(spring, t, velocity) - 1) >= AT_REST) last = t;
  return Math.round((last + STEP) * 1000);
}

const STOPS = 32;

/** The spring as a CSS `linear()` timing function over its settle time: what CSS and Element.animate play. */
export function springLinear(spring: Spring, velocity = 0): string {
  const seconds = springSettleMs(spring, velocity) / 1000;
  const stops = Array.from({ length: STOPS + 1 }, (_, i) =>
    i === STOPS ? "1" : String(Number(springAt(spring, (i / STOPS) * seconds, velocity).toFixed(4))),
  );
  return `linear(${stops.join(", ")})`;
}

/** cubic-bezier(x1, y1, x2, y2): every control point within [0, 1]. */
export type Bezier = readonly [x1: number, y1: number, x2: number, y2: number];

/** How far a curve may stand from its spring, as a share of the travel, and still play it: 3% (12 px across a phone). */
export const BEZIER_TOLERANCE = 0.03;

const along = (p1: number, p2: number, t: number): number =>
  3 * p1 * t * (1 - t) ** 2 + 3 * p2 * t * t * (1 - t) + t ** 3;

const slopeAlong = (p1: number, p2: number, t: number): number =>
  3 * p1 * (1 - t) ** 2 + 6 * (p2 - p1) * t * (1 - t) + 3 * (1 - p2) * t * t;

/**
 * Where a cubic-bezier timing function stands at progress `x`, as CSS evaluates it: the curve's parameter for `x` by
 * Newton's method, as browsers solve it, halving the interval instead where the slope is too flat to step on. A
 * release's spring is fitted by evaluating this some hundred thousand times, so it has to take a few steps, not 24.
 */
export function bezierAt([x1, y1, x2, y2]: Bezier, x: number): number {
  let t = x;
  for (let step = 0; step < 8; step++) {
    const off = along(x1, x2, t) - x;
    if (Math.abs(off) < 1e-7) return along(y1, y2, t);
    const slope = slopeAlong(x1, x2, t);
    if (Math.abs(slope) < 1e-6) break;
    t -= off / slope;
    if (t < 0 || t > 1) break;
  }
  let low = 0;
  let high = 1;
  for (let step = 0; step < 24; step++) {
    t = (low + high) / 2;
    if (along(x1, x2, t) < x) low = t;
    else high = t;
  }
  return along(y1, y2, (low + high) / 2);
}

/** The furthest a curve stands from the spring's path over the spring's settle time, as a share of the travel. */
export function bezierError(bezier: Bezier, spring: Spring, velocity = 0, points = 200): number {
  const seconds = springSettleMs(spring, velocity) / 1000;
  let worst = 0;
  for (let i = 0; i <= points; i++)
    worst = Math.max(
      worst,
      Math.abs(bezierAt(bezier, i / points) - springAt(spring, (i / points) * seconds, velocity)),
    );
  return worst;
}

const unit = (value: number): number => Math.min(1, Math.max(0, value));
const bezierOf = (p: readonly number[], round: (n: number) => number = (n) => n): Bezier => [
  round(unit(p[0] ?? 0)),
  round(unit(p[1] ?? 0)),
  round(unit(p[2] ?? 0)),
  round(unit(p[3] ?? 0)),
];

/** Nelder-Mead over the four control points, kept within [0, 1]: the lowest cost the search finds from `start`. */
function search(cost: (b: Bezier) => number, start: Bezier): { readonly at: Bezier; readonly cost: number } {
  let points: Bezier[] = [start, ...[0, 1, 2, 3].map((k) => bezierOf(start.map((v, i) => (i === k ? v + 0.12 : v))))];
  let costs = points.map(cost);
  for (let round = 0; round < 300; round++) {
    const order = costs.map((_, i) => i).toSorted((a, b) => (costs[a] ?? 0) - (costs[b] ?? 0));
    points = order.map((i) => points[i] ?? start);
    costs = order.map((i) => costs[i] ?? 0);
    const [best, , , worse, worst] = points;
    if (best === undefined || worse === undefined || worst === undefined) break;
    if ((costs[4] ?? 0) - (costs[0] ?? 0) < 1e-9) break;
    const centre = [0, 1, 2, 3].map((k) => points.slice(0, 4).reduce((sum, p) => sum + (p[k] ?? 0), 0) / 4);
    const toward = (f: number): Bezier => bezierOf(centre.map((c, k) => c + f * ((worst[k] ?? 0) - c)));
    const reflected = toward(-1);
    const reflectedCost = cost(reflected);
    if (reflectedCost < (costs[0] ?? 0)) {
      const expanded = toward(-2);
      const expandedCost = cost(expanded);
      [points[4], costs[4]] = expandedCost < reflectedCost ? [expanded, expandedCost] : [reflected, reflectedCost];
    } else if (reflectedCost < (costs[3] ?? 0)) {
      [points[4], costs[4]] = [reflected, reflectedCost];
    } else {
      const contracted = toward(0.5);
      const contractedCost = cost(contracted);
      if (contractedCost < (costs[4] ?? 0)) [points[4], costs[4]] = [contracted, contractedCost];
      else {
        points = points.map((p, i) =>
          i === 0 ? p : bezierOf(p.map((v, k) => (best[k] ?? 0) + 0.5 * (v - (best[k] ?? 0)))),
        );
        costs = points.map(cost);
      }
    }
  }
  return { at: points[0] ?? start, cost: costs[0] ?? Number.POSITIVE_INFINITY };
}

/**
 * The cubic-bezier that plays the spring over its settle time, or null when none comes within BEZIER_TOLERANCE (a
 * release so fast the spring overshoots its end). WebKit hands a transform eased by a cubic-bezier to Core Animation,
 * where a linear() one is played on the page's main thread, frame by frame (#3088).
 */
export function springBezier(spring: Spring, velocity = 0): Bezier | null {
  const seconds = springSettleMs(spring, velocity) / 1000;
  const xs = Array.from({ length: 33 }, (_, i) => i / 32);
  const path = xs.map((x) => springAt(spring, x * seconds, velocity));
  const cost = (bezier: Bezier): number => {
    let worst = 0;
    let squares = 0;
    xs.forEach((x, i) => {
      const off = Math.abs(bezierAt(bezier, x) - (path[i] ?? 0));
      worst = Math.max(worst, off);
      squares += off * off;
    });
    return worst + squares / xs.length;
  };
  // A release's own speed is the curve's first slope: one start begins there, the others where resting springs end up.
  const lead = Math.min(0.3, 1 / Math.max(1e-3, velocity * seconds));
  const starts: Bezier[] = [
    [0.3, 0.5, 0.05, 1],
    [0.2, 0.3, 0.1, 1],
    [lead / 2, unit(velocity * seconds * (lead / 2)), 0.05, 1],
  ];
  const found = starts.map((start) => search(cost, start)).reduce((a, b) => (b.cost < a.cost ? b : a));
  const bezier = bezierOf(found.at, (n) => Number(n.toFixed(3)));
  return bezierError(bezier, spring, velocity) <= BEZIER_TOLERANCE ? bezier : null;
}

export const bezierCss = ([x1, y1, x2, y2]: Bezier): string => `cubic-bezier(${x1}, ${y1}, ${x2}, ${y2})`;

/**
 * A spring as a duration and timing function, for Element.animate: a cubic-bezier that plays it within
 * BEZIER_TOLERANCE when there is one, which WebKit runs on the compositor, else the spring's own linear().
 */
export function springTiming(spring: Spring, velocity = 0): { readonly duration: number; readonly easing: string } {
  const bezier = springBezier(spring, velocity);
  return {
    duration: springSettleMs(spring, velocity),
    easing: bezier === null ? springLinear(spring, velocity) : bezierCss(bezier),
  };
}
