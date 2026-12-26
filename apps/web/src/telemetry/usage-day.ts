import type { TelemetryAttributes } from "@doriface/telemetry";
import type { StorageLike } from "../storage/guarded.ts";
import { type ExclusiveLock, originLock, utcDay } from "./daily-once.ts";

/** This install's counts for today and for the last day that ended unsent. */
export const USAGE_DAY_KEY = "doriface.telemetry.usage-day.v1";
// Only a successful flush under the origin lock advances this date. A late counter write cannot overwrite it.
const SENT_DAY_KEY = "doriface.telemetry.usage-day-sent.v1";

/** What a day counts, each named after the `omo.doriterm_usage_day` attribute it becomes. */
export type UsageCounter =
  | "sessions"
  | "terminals_opened"
  | "splits"
  | "answers"
  | "remote_answers"
  | "notices_tapped"
  | "browser_loads"
  | "key_bar_presses"
  | "active_ms";

/** What a day keeps the highest value of. */
export type UsagePeak = "agent_terminals_max";

interface DayCounts {
  readonly day: string;
  readonly counts: Readonly<Record<string, number>>;
  /** The machines reached that day, to count them once each; kept on this device only, and never sent. */
  readonly reached: readonly string[];
}

interface UsageRecord {
  readonly open?: DayCounts | undefined;
  readonly ended?: DayCounts | undefined;
  readonly lastSent?: string | undefined;
}

const ATTRIBUTES: Readonly<Record<UsageCounter | UsagePeak, readonly [name: string, max: number]>> = {
  sessions: ["omo.sessions_count", 1_000],
  terminals_opened: ["omo.terminals_opened_count", 1_000],
  splits: ["omo.splits_count", 1_000],
  answers: ["omo.answers_count", 1_000],
  remote_answers: ["omo.remote_answers_count", 1_000],
  notices_tapped: ["omo.notices_tapped_count", 1_000],
  browser_loads: ["omo.browser_loads_count", 1_000],
  key_bar_presses: ["omo.key_bar_presses_count", 100_000],
  agent_terminals_max: ["omo.agent_terminals_max", 1_000],
  active_ms: ["omo.active_minutes", 1_440],
};

/** One day's counts as `omo.doriterm_usage_day` carries them: every counter, 0 when nothing happened, clamped. */
export function usageDayAttributes(counts: DayCounts): TelemetryAttributes {
  const attributes: Record<string, string | number> = { "omo.day_utc": counts.day };
  for (const [counter, [name, max]] of Object.entries(ATTRIBUTES)) {
    const raw = counts.counts[counter] ?? 0;
    const value = counter === "active_ms" ? Math.floor(raw / 60_000) : raw;
    attributes[name] = Math.min(max, Math.max(0, Math.round(value)));
  }
  attributes["omo.machines_reached_count"] = Math.min(1_000, counts.reached.length);
  return attributes;
}

export interface UsageDayOptions {
  readonly storage: StorageLike;
  /** Whether usage analytics is allowed now: nothing is counted otherwise. */
  readonly allowed: () => boolean;
  readonly now?: () => number;
  readonly lock?: ExclusiveLock;
}

/**
 * The day's counts, kept on this device until the day ends. Counting starts only once usage analytics is allowed, and
 * `clear` (consent withdrawn) deletes every count. A summary goes out once per day at most: on the first count or flush
 * after the UTC day turned, while the app runs or on its next start when the day ended while it was closed. The last day
 * sent is kept, so a second tab, a restart or a repeated flush never sends that day again.
 */
export class UsageDay {
  readonly #storage: StorageLike;
  readonly #allowed: () => boolean;
  readonly #now: () => number;
  readonly #lock: ExclusiveLock;

  constructor(options: UsageDayOptions) {
    this.#storage = options.storage;
    this.#allowed = options.allowed;
    this.#now = options.now ?? Date.now;
    this.#lock = options.lock ?? originLock;
  }

  /** Adds `by` to `counter` on the day of `at` (now by default): a span that began before midnight credits that day. */
  add(counter: UsageCounter, by = 1, at = this.#now()): void {
    this.#change(at, (day) => ({ ...day, counts: { ...day.counts, [counter]: (day.counts[counter] ?? 0) + by } }));
  }

  /** Keeps the highest `value` of `peak` seen today. */
  peak(peak: UsagePeak, value: number): void {
    this.#change(this.#now(), (day) =>
      value <= (day.counts[peak] ?? 0) ? day : { ...day, counts: { ...day.counts, [peak]: value } },
    );
  }

  /** A machine this device reached today, by a key that stays on this device. */
  reach(machine: string): void {
    this.#change(this.#now(), (day) =>
      day.reached.includes(machine) ? day : { ...day, reached: [...day.reached, machine] },
    );
  }

  /** Sends the day that ended, if one is waiting and was not sent before; `send` settles true once it was queued. */
  flush(send: (attributes: TelemetryAttributes) => Promise<boolean>): Promise<void> {
    return this.#lock(USAGE_DAY_KEY, async () => {
      const kept = this.#read();
      // Nothing was ever counted here (no consent yet): nothing is written either.
      if (kept.open === undefined && kept.ended === undefined) return;
      const record = this.#rolled(kept);
      this.#write(record);
      const ended = record.ended;
      if (ended === undefined) return;
      if (record.lastSent !== undefined && ended.day <= record.lastSent) {
        return this.#write({ ...record, ended: undefined });
      }
      if (!(await send(usageDayAttributes(ended)))) return;
      this.#storage.setItem(SENT_DAY_KEY, ended.day);
      // Re-read: another count may have landed on today while the send was out.
      const now = this.#read();
      this.#write({ ...now, ended: now.ended?.day === ended.day ? undefined : now.ended, lastSent: ended.day });
    });
  }

  /** Consent withdrawn: every count goes. The last day sent stays, so that day is never sent twice. */
  clear(): void {
    const { lastSent } = this.#read();
    if (lastSent === undefined) this.#storage.removeItem(USAGE_DAY_KEY);
    else this.#write({ lastSent });
  }

  /** Forgetting the install starts a new one, which has sent nothing. */
  forget(): void {
    this.#storage.removeItem(USAGE_DAY_KEY);
    this.#storage.removeItem(SENT_DAY_KEY);
  }

  #change(at: number, change: (day: DayCounts) => DayCounts): void {
    if (!this.#allowed()) return;
    const day = utcDay(at);
    const record = this.#rolled(this.#read());
    if (record.open?.day === day) return this.#write({ ...record, open: change(record.open) });
    if (record.ended?.day === day) return this.#write({ ...record, ended: change(record.ended) });
    // A stretch that began before midnight, credited after it: that day becomes the one waiting to go out, unless it
    // already went out or an even later day is waiting.
    const later = record.lastSent !== undefined && record.lastSent >= day;
    if (day < utcDay(this.#now()) && !later && (record.ended === undefined || record.ended.day < day)) {
      this.#write({ ...record, ended: change({ day, counts: {}, reached: [] }) });
    }
  }

  /** The record as of today: a day that has ended moves to `ended` (replacing an older one that never went out). */
  #rolled(record: UsageRecord): UsageRecord {
    const today = utcDay(this.#now());
    if (record.open !== undefined && record.open.day >= today) return record;
    const ended = record.open !== undefined && record.open.day < today ? record.open : record.ended;
    return { ...record, open: { day: today, counts: {}, reached: [] }, ended };
  }

  #read(): UsageRecord {
    try {
      const parsed: unknown = JSON.parse(this.#storage.getItem(USAGE_DAY_KEY) ?? "{}");
      if (typeof parsed !== "object" || parsed === null) return {};
      // Older installs kept the date in the counts record alone.
      const lastSent: unknown = this.#storage.getItem(SENT_DAY_KEY) ?? Reflect.get(parsed, "lastSent");
      return {
        open: dayOf(Reflect.get(parsed, "open")),
        ended: dayOf(Reflect.get(parsed, "ended")),
        lastSent: typeof lastSent === "string" ? lastSent : undefined,
      };
    } catch {
      // A record another build wrote in a shape this one cannot read: start the day over.
      return {};
    }
  }

  #write(record: UsageRecord): void {
    this.#storage.setItem(USAGE_DAY_KEY, JSON.stringify(record));
  }
}

function dayOf(value: unknown): DayCounts | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const day: unknown = Reflect.get(value, "day");
  const counts: unknown = Reflect.get(value, "counts");
  const reached: unknown = Reflect.get(value, "reached");
  if (typeof day !== "string" || typeof counts !== "object" || counts === null) return undefined;
  return {
    day,
    counts: Object.fromEntries(Object.entries(counts).filter((entry) => typeof entry[1] === "number")),
    reached: Array.isArray(reached) ? reached.filter((each): each is string => typeof each === "string") : [],
  };
}

/** Waits `ms`, then runs `run`; answers how to cancel. */
export type Schedule = (ms: number, run: () => void) => () => void;

const browserSchedule: Schedule = (ms, run) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

const notScheduled = (): void => undefined;

/** Milliseconds from `now` to the next UTC midnight. */
export function untilNextUtcDay(now: number): number {
  const next = new Date(now);
  next.setUTCHours(24, 0, 0, 0);
  return next.getTime() - now;
}

/**
 * Sends the day that ended while the app was closed now, and each later one as its UTC day turns while the app runs.
 * `beforeFlush` runs first each time (the foreground time counted so far is credited to the day it belongs to).
 */
export function followUsageDays(
  flush: () => Promise<void>,
  now: () => number = Date.now,
  schedule: Schedule = browserSchedule,
  beforeFlush: () => void = () => undefined,
): () => void {
  let cancel = notScheduled;
  const turn = (): void => {
    beforeFlush();
    void flush();
    cancel = schedule(untilNextUtcDay(now()), turn);
  };
  turn();
  return () => cancel();
}
