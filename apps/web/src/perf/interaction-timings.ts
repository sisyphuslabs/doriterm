import { guardedLocalStorage, type StorageLike } from "../storage/guarded.ts";

/**
 * How long this device waited, kept locally for the /perf page (Doriterm sends no telemetry): so a phone's own numbers
 * can be read back and compared across builds. Each build keeps its own samples; the two latest builds are kept, so one
 * copy after an update holds the build before it and the build after it.
 */
export type TimingKind = "firstScreen" | "tap" | "terminalOpen" | "longFrame";
export const TIMING_KINDS: readonly TimingKind[] = ["firstScreen", "tap", "terminalOpen", "longFrame"];

type BuildSamples = Readonly<Record<TimingKind, readonly number[]>>;
export interface TimingLog {
  /** Newest build first. */
  readonly builds: readonly { readonly build: string; readonly samples: BuildSamples }[];
}

export interface TimingSummary {
  readonly n: number;
  readonly p50: number;
  readonly p90: number;
  readonly max: number;
}

const KEY = "doriface.interactionTimings";
const KEEP_BUILDS = 2;
const KEEP_SAMPLES = 200;
const EMPTY: TimingLog = { builds: [] };
const NO_SAMPLES: BuildSamples = { firstScreen: [], tap: [], terminalOpen: [], longFrame: [] };

const numbers = (value: unknown): number[] =>
  Array.isArray(value) ? value.filter((v): v is number => typeof v === "number" && Number.isFinite(v)) : [];

export function readTimings(storage: StorageLike = guardedLocalStorage()): TimingLog {
  let saved: unknown = null;
  try {
    saved = JSON.parse(storage.getItem(KEY) ?? "null");
  } catch {
    // Not JSON: nothing kept, and the next sample writes a whole log over it.
  }
  const builds = Reflect.get(Object(saved), "builds");
  if (!Array.isArray(builds)) return EMPTY;
  return {
    builds: builds
      .flatMap((entry: unknown) => {
        const build = Reflect.get(Object(entry), "build");
        const samples = Object(Reflect.get(Object(entry), "samples"));
        if (typeof build !== "string") return [];
        return [
          {
            build,
            samples: {
              firstScreen: numbers(samples.firstScreen),
              tap: numbers(samples.tap),
              terminalOpen: numbers(samples.terminalOpen),
              longFrame: numbers(samples.longFrame),
            },
          },
        ];
      })
      .slice(0, KEEP_BUILDS),
  };
}

/** The log with one more sample for `build`, which becomes the newest; the oldest build beyond two is dropped. */
export function withSample(log: TimingLog, build: string, kind: TimingKind, ms: number): TimingLog {
  const current = log.builds.find((entry) => entry.build === build)?.samples ?? NO_SAMPLES;
  const samples = { ...current, [kind]: [...current[kind], Math.round(ms)].slice(-KEEP_SAMPLES) };
  const others = log.builds.filter((entry) => entry.build !== build);
  return { builds: [{ build, samples }, ...others].slice(0, KEEP_BUILDS) };
}

export function recordTiming(
  build: string,
  kind: TimingKind,
  ms: number,
  storage: StorageLike = guardedLocalStorage(),
): void {
  storage.setItem(KEY, JSON.stringify(withSample(readTimings(storage), build, kind, ms)));
}

export function resetTimings(storage: StorageLike = guardedLocalStorage()): void {
  storage.removeItem(KEY);
}

export function summarize(samples: readonly number[]): TimingSummary {
  const sorted = samples.toSorted((a, b) => a - b);
  // Nearest rank: the smallest sample with at least q of all samples at or below it.
  const at = (q: number): number => sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)] ?? 0;
  return { n: sorted.length, p50: at(0.5), p90: at(0.9), max: sorted.at(-1) ?? 0 };
}
