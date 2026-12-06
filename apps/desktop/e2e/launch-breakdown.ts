import { LAUNCH_STEPS, type LaunchTrace } from "../src/shared/launch-trace.ts";

/** What the launching process saw itself, as epoch milliseconds: the spawn and the host's ready line. */
export interface LaunchWitness {
  readonly spawnedAt: number;
  /** When the guard wrapper started the real host (its record), if it did. */
  readonly hostSpawnedAt: number | undefined;
  /** When the app printed the host's `listening on` line. */
  readonly hostUpAt: number | undefined;
}

/** Each step of one launch in milliseconds since the spawn, in launch order; a step that never happened is absent. */
export type LaunchBreakdown = Readonly<Record<string, number>>;

export function launchBreakdown(trace: LaunchTrace, witness: LaunchWitness): LaunchBreakdown {
  const since = (at: number | undefined): number | undefined =>
    at === undefined ? undefined : Math.round((at - witness.spawnedAt) * 10) / 10;
  const entries: [string, number | undefined][] = [
    ["processStart", since(trace.processStart)],
    ...LAUNCH_STEPS.filter((step) => step !== "firstPrompt").map((step): [string, number | undefined] => [
      step,
      since(trace.steps[step]),
    ]),
    ["firstPaint", since(trace.paints["first-paint"])],
    ["firstContentfulPaint", since(trace.paints["first-contentful-paint"])],
    ["hostSpawned", since(witness.hostSpawnedAt)],
    ["hostUp", since(witness.hostUpAt)],
    ["firstPrompt", since(trace.steps.firstPrompt)],
  ];
  return Object.fromEntries(entries.filter((entry): entry is [string, number] => entry[1] !== undefined));
}

/** The steps that must all be there, in this order, for a launch that reached its prompt. */
export const ORDERED_STEPS = ["mainStart", "mainLoaded", "appReady", "windowCreated", "shown", "firstPrompt"] as const;

/** The first step of ORDERED_STEPS that is missing or earlier than the one before it, if any. */
export function outOfOrder(breakdown: LaunchBreakdown): string | undefined {
  let previous = Number.NEGATIVE_INFINITY;
  for (const step of ORDERED_STEPS) {
    const at = breakdown[step];
    if (at === undefined || at < previous) return step;
    previous = at;
  }
  return undefined;
}
