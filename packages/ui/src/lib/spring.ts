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

/** A spring as a duration and timing function, for Element.animate and for CSS. */
export const springTiming = (spring: Spring, velocity = 0): { readonly duration: number; readonly easing: string } => ({
  duration: springSettleMs(spring, velocity),
  easing: springLinear(spring, velocity),
});
