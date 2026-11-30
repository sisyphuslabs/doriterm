import type { Clock } from "./clock.ts";

/**
 * How adds of attached machines are paced (#3075). Every `machine.add` of an attached machine starts a line through a
 * member (a `doriface-host connect` and its reach), so a member listing many machines that cannot be reached must not
 * cost one line per machine per poll: one run has at most `concurrency` adds in flight, every machine together at most
 * `budget` adds in any `windowMs`, and a machine whose add failed waits `firstBackoffMs`, doubling with each failure in a
 * row up to `maxBackoffMs`. Fifty machines that never answer thus cost at most 6 adds a minute (66 in the first 10
 * minutes), and once each waits the full backoff, one add per machine every 30 minutes.
 */
export const ATTACHED_ADD_LIMITS = {
  concurrency: 4,
  budget: 6,
  windowMs: 60_000,
  firstBackoffMs: 30_000,
  maxBackoffMs: 1_800_000,
} as const;

/** A machine an add may be tried for: `entry` is what its member's document says of it, so a change starts it over. */
export interface Paced {
  readonly key: string;
  readonly entry: string;
}

interface Failing {
  readonly entry: string;
  readonly failures: number;
  readonly nextAt: number;
  readonly reason: string;
}

/** The backoff of each machine whose add failed, and the budget every add is charged to. */
export class AddPacer {
  readonly #clock: Clock;
  readonly #failing = new Map<string, Failing>();
  #tried: readonly number[] = [];

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  /** The machines whose backoff is over, those waiting longest first, so none starves behind ones that keep failing. */
  due<T>(machines: readonly T[], pacedOf: (machine: T) => Paced): readonly T[] {
    const now = this.#clock.now();
    const dueAt = (machine: T): number => {
      const { key, entry } = pacedOf(machine);
      const failing = this.#failing.get(key);
      return failing === undefined || failing.entry !== entry ? Number.NEGATIVE_INFINITY : failing.nextAt;
    };
    return machines.filter((machine) => dueAt(machine) <= now).toSorted((a, b) => dueAt(a) - dueAt(b));
  }

  /** Charges one add to the budget; false when the window has none left. */
  take(): boolean {
    const now = this.#clock.now();
    this.#tried = this.#tried.filter((at) => at > now - ATTACHED_ADD_LIMITS.windowMs);
    if (this.#tried.length >= ATTACHED_ADD_LIMITS.budget) return false;
    this.#tried = [...this.#tried, now];
    return true;
  }

  /** Starts `machine`'s next wait; true when `reason` is new for it, so the failure is logged once per reason. */
  failed(machine: Paced, reason: string): boolean {
    const previous = this.#failing.get(machine.key);
    const failures = previous !== undefined && previous.entry === machine.entry ? previous.failures + 1 : 1;
    const { firstBackoffMs, maxBackoffMs } = ATTACHED_ADD_LIMITS;
    const wait = Math.min(firstBackoffMs * 2 ** (failures - 1), maxBackoffMs);
    this.#failing.set(machine.key, { entry: machine.entry, failures, nextAt: this.#clock.now() + wait, reason });
    return previous?.reason !== reason;
  }

  succeeded(key: string): void {
    this.#failing.delete(key);
  }

  /** Forgets every machine not in `keys`: one listed again later starts with no wait. */
  keep(keys: ReadonlySet<string>): void {
    for (const key of this.#failing.keys()) if (!keys.has(key)) this.#failing.delete(key);
  }
}

/** Runs `run` over `items` with at most `limit` in flight. */
export async function runLimited<T>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<void>,
): Promise<void> {
  const queue = [...items];
  const worker = async (): Promise<void> => {
    const item = queue.shift();
    if (item === undefined) return;
    await run(item);
    return worker();
  };
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, worker));
}
