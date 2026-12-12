import type { StorageLike } from "../storage/guarded.ts";

/** The UTC day each once-a-day event was last queued on, by event key: one JSON object in one key. */
export const TELEMETRY_DAILY_KEY = "doriface.telemetry.daily.v1";

/** The UTC calendar day of `ms`, as `omo.day_utc` spells it (`YYYY-MM-DD`). */
export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Runs `run` while holding the lock `name`, exclusive across every tab and window of this origin. */
export type ExclusiveLock = (name: string, run: () => Promise<void>) => Promise<void>;

/**
 * The Web Locks API, which every tab of an origin shares. Without it (an old engine) there is one tab's word only.
 */
export const originLock = <T>(name: string, run: () => Promise<T>): Promise<T> => {
  const locks: unknown = typeof navigator === "object" ? Reflect.get(navigator, "locks") : undefined;
  if (typeof locks !== "object" || locks === null) return run();
  return (locks as { request(name: string, run: () => Promise<T>): Promise<T> }).request(name, run);
};

/**
 * Lets an event go out at most once per install per UTC day. A day is marked only once its send reports the event
 * queued: a send that consent, a gate or the schema kept out leaves the day open, so a later call (consent given,
 * the app back in front) still counts it. Nothing is held back here; the send decides at once.
 */
export class DailyOnce {
  readonly #storage: StorageLike;
  readonly #now: () => number;
  /** Keys whose send is out: a second call in the meantime must not send the same day twice. */
  readonly #pending = new Set<string>();

  readonly #lock: ExclusiveLock;

  constructor(storage: StorageLike, now: () => number = Date.now, lock: ExclusiveLock = originLock) {
    this.#storage = storage;
    this.#now = now;
    this.#lock = lock;
  }

  /**
   * Tabs share the install and its marks, so the check, the send and the mark run under one origin-wide lock: a second
   * tab waits, then reads the first tab's mark and sends nothing, and two keys never write over each other's mark.
   */
  async send(key: string, send: (day: string) => Promise<boolean>): Promise<void> {
    if (this.#marks()[key] === utcDay(this.#now()) || this.#pending.has(key)) return;
    this.#pending.add(key);
    try {
      // One lock for every key: all marks share one stored object, so each read-and-write of it must be alone.
      await this.#lock(TELEMETRY_DAILY_KEY, async () => {
        const day = utcDay(this.#now());
        if (this.#marks()[key] === day) return;
        if (await send(day)) {
          this.#storage.setItem(TELEMETRY_DAILY_KEY, JSON.stringify({ ...this.#marks(), [key]: day }));
        }
      });
    } finally {
      this.#pending.delete(key);
    }
  }

  /** Forgets every mark, as forgetting the install starts a new one that has sent nothing today. */
  clear(): void {
    this.#storage.removeItem(TELEMETRY_DAILY_KEY);
  }

  #marks(): Readonly<Record<string, string>> {
    try {
      const parsed: unknown = JSON.parse(this.#storage.getItem(TELEMETRY_DAILY_KEY) ?? "{}");
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
      return Object.fromEntries(Object.entries(parsed).filter((entry) => typeof entry[1] === "string"));
    } catch {
      // A mark another build wrote in a shape this one cannot read: the day is simply open again.
      return {};
    }
  }
}
