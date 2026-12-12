import type { TrackResult } from "@doriface/telemetry";
import { TELEMETRY_SUBDIR } from "@doriface/telemetry/node";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const DAILY_ACTIVE_FILE = "daily-active.json";
export const DAY_MS = 86_400_000;

/** Starts a timer and answers its cancel. */
export type StartTimer = (run: () => void, ms: number) => () => void;

export const realTimer: StartTimer = (run, ms) => {
  const handle = setTimeout(run, ms);
  handle.unref();
  return () => clearTimeout(handle);
};

/** The UTC date of `ms`, as `omo.day_utc` carries it. */
export const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Milliseconds from `ms` to the next UTC midnight. */
export const untilNextUtcDay = (ms: number): number => DAY_MS - (ms % DAY_MS);

/**
 * The last UTC day one daily event was sent. It lives in the telemetry folder beside the install id and preferences,
 * written as that folder's files are; a missing or unreadable file names no day, and is written over once a day is sent.
 */
export class DayMarker {
  readonly #file: string;

  constructor(stateDir: string, name: string) {
    this.#file = join(stateDir, TELEMETRY_SUBDIR, name);
  }

  last(): string | undefined {
    let saved: unknown;
    try {
      saved = JSON.parse(readFileSync(this.#file, "utf8"));
    } catch {
      return undefined;
    }
    const day: unknown = typeof saved === "object" && saved !== null ? Reflect.get(saved, "day") : undefined;
    return typeof day === "string" ? day : undefined;
  }

  mark(day: string): void {
    mkdirSync(dirname(this.#file), { recursive: true, mode: 0o700 });
    writeFileSync(this.#file, JSON.stringify({ day }), { mode: 0o600 });
  }
}

export interface DailyActiveOptions {
  readonly stateDir: string;
  readonly now: () => number;
  readonly timer: StartTimer;
  /** Tracks the day's `daily_active`; only a queued event marks the day as sent. */
  readonly send: (dayUtc: string) => TrackResult;
  readonly log: (line: string) => void;
}

/**
 * The host's `daily_active`: at most once per install per UTC day. The last day sent is kept beside the install id,
 * and a day is marked only once its event was queued, so a day the consent gate dropped is tried again on the next
 * tick: the next UTC midnight while the host runs, its next start, or a change of the telemetry preferences.
 */
export class DailyActive {
  readonly #options: DailyActiveOptions;
  readonly #sent: DayMarker;
  #cancel: () => void = () => undefined;

  constructor(options: DailyActiveOptions) {
    this.#options = options;
    this.#sent = new DayMarker(options.stateDir, DAILY_ACTIVE_FILE);
  }

  /** Sends today's event if it was not sent yet, then ticks again at every UTC midnight until stopped. */
  start(): void {
    this.tick();
    this.#arm();
  }

  stop(): void {
    this.#cancel();
  }

  tick(): void {
    const { now, send, log } = this.#options;
    try {
      const day = utcDay(now());
      if (this.#sent.last() === day) return;
      if (send(day).kind === "queued") this.#sent.mark(day);
    } catch (error) {
      log(`telemetry: daily active: ${String(error)}`);
    }
  }

  #arm(): void {
    const { now, timer } = this.#options;
    this.#cancel = timer(() => {
      this.tick();
      this.#arm();
    }, untilNextUtcDay(now()));
  }
}
