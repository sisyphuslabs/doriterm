import { CloseCode } from "@doriface/crypto";

/**
 * How many relay upgrades the page opens in any minute, across every dial it makes: fresh connects and session resumes,
 * for every machine it reaches (#2933 review). A web page's dials carry no pass proof, so the relay charges each socket to
 * the per-source limit: 60 upgrades a minute per source address (docs/transport.md, the relay section). A fresh connect
 * opens up to 3 sockets (best-of-3) and a resume 1, so a dial costs its sockets. The page keeps to 45, which leaves 15 for
 * another tab or device behind the same address.
 *
 * One machine never waits on it: its fresh-connect ladder (store.ts) dials about 12 times in its first minute, 36
 * upgrades, and a resume's ladder (session-resume.ts) about 24, 24 upgrades. Two or more machines down at once share it.
 * When the relay itself is not reached, as when the network goes, one asks for all of them (#5381, {@link DialBudget.acquire}).
 */
export const RELAY_UPGRADES_PER_MINUTE = 45;
/** Dials the page can do without, on top of the machines' own: together they stay within the relay's 60 a minute. */
export const SPARE_DIALS_PER_MINUTE = 15;
/** While a relay is not reached, one of the machines out of view dials it this often. */
export const UNREACHED_TURN_MS = 10_000;

const MINUTE_MS = 60_000;

interface Spent {
  readonly at: number;
  readonly cost: number;
}

/** Whether a machine is the one the workspace shows; a dial that waits hears when that changes. */
export class DialPlace {
  #inView = true;
  /** Its dial waits for the page's own limit. */
  limited = false;
  readonly #listeners = new Set<() => void>();

  get inView(): boolean {
    return this.#inView;
  }

  set(inView: boolean): void {
    if (inView === this.#inView) return;
    this.#inView = inView;
    for (const listener of this.#listeners) listener();
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}

/** A connect ran out of time while its dial waited for the page's own limit: the host was not even asked. */
export class DialLimitError extends Error {
  override readonly name = "DialLimitError";
  readonly code = CloseCode.RateLimited;
}

/** Where a dial goes, and for which machine. */
export interface DialTarget {
  readonly relayUrl: string;
  readonly place?: DialPlace | undefined;
}

/** A sliding minute of upgrades: a dial waits until its sockets fit in it, then counts them. */
export class DialBudget {
  readonly #perMinute: number;
  readonly #now: () => number;
  #spent: Spent[] = [];
  #spared: number[] = [];
  /** The relays the last dial did not reach, and when the turn of the machines out of view began. */
  readonly #unreached = new Map<string, number>();
  readonly #waiting = new Set<() => void>();
  /** Dials that opened: one that fails later than another opened says nothing about the relay any more. */
  #opened = 0;

  constructor(perMinute: number, now: () => number = Date.now) {
    this.#perMinute = perMinute;
    this.#now = now;
  }

  /** Milliseconds until `cost` more upgrades fit in the last minute: 0 when they fit now. */
  waitMs(cost: number): number {
    const now = this.#now();
    this.#spent = this.#spent.filter(({ at }) => now - at < MINUTE_MS);
    let used = this.#spent.reduce((sum, spent) => sum + spent.cost, 0);
    if (used + cost <= this.#perMinute) return 0;
    // The oldest upgrades leave the minute first: wait until enough of them have gone for this dial to fit.
    for (const spent of this.#spent) {
      used -= spent.cost;
      if (used + cost <= this.#perMinute) return MINUTE_MS - (now - spent.at);
    }
    return 0;
  }

  /**
   * Waits until `cost` upgrades fit, then counts them; rejects with the signal's reason if the dial is cancelled first.
   * While `to`'s relay is not reached, another dial would only meet the same: the machine in view goes on, and the others
   * wait for the first dial that opens ({@link watch}) or for their turn ({@link UNREACHED_TURN_MS}).
   */
  async acquire(cost: number, signal?: AbortSignal, to?: DialTarget): Promise<void> {
    const place = to?.place;
    for (let wait = this.#waitFor(cost, to); wait > 0; wait = this.#waitFor(cost, to)) {
      if (place !== undefined) place.limited = this.waitMs(cost) > 0;
      // oxlint-disable-next-line no-await-in-loop -- the budget is asked again once the wait is over
      await this.#sleep(wait, signal, place);
    }
    if (place !== undefined) place.limited = false;
    signal?.throwIfAborted();
    this.#spent.push({ at: this.#now(), cost });
    if (to?.place?.inView === false && this.#unreached.has(to.relayUrl)) this.#unreached.set(to.relayUrl, this.#now());
  }

  /**
   * One socket for a question that can wait for another time, or false when there is none to spare. A machine's dial never
   * waits for these: they are counted apart, and they give way to it.
   */
  takeSpare(relayUrl: string): boolean {
    const now = this.#now();
    this.#spared = this.#spared.filter((at) => now - at < MINUTE_MS);
    const taken = this.#spared.length;
    if (this.#unreached.has(relayUrl) || taken >= SPARE_DIALS_PER_MINUTE || this.waitMs(taken + 1) > 0) return false;
    this.#spared.push(now);
    return true;
  }

  /** Learns from a dial whether the relay is reached. Its refusals come on an open socket, so one that refuses is. */
  async watch<T>(relayUrl: string, opening: Promise<T>, signal?: AbortSignal): Promise<T> {
    const before = this.#opened;
    try {
      const opened = await opening;
      this.#opened += 1;
      if (this.#unreached.delete(relayUrl)) for (const wake of this.#waiting) wake();
      return opened;
    } catch (error) {
      const says = signal?.aborted !== true && before === this.#opened;
      if (says && !this.#unreached.has(relayUrl)) this.#unreached.set(relayUrl, this.#now());
      throw error;
    }
  }

  #waitFor(cost: number, to: DialTarget | undefined): number {
    const asked = to?.place?.inView === false ? this.#unreached.get(to.relayUrl) : undefined;
    return Math.max(this.waitMs(cost), asked === undefined ? 0 : asked + UNREACHED_TURN_MS - this.#now());
  }

  /** Ends early when a relay is reached or the machine comes into view. */
  #sleep(ms: number, signal: AbortSignal | undefined, place: DialPlace | undefined): Promise<void> {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const aborted = (): void => reject(signal?.reason);
    if (signal?.aborted === true) aborted();
    const timer = setTimeout(resolve, ms);
    this.#waiting.add(resolve);
    const unsubscribe = place?.subscribe(resolve);
    signal?.addEventListener("abort", aborted, { once: true });
    return promise.finally(() => {
      clearTimeout(timer);
      this.#waiting.delete(resolve);
      unsubscribe?.();
      signal?.removeEventListener("abort", aborted);
    });
  }
}

/** The page's one budget: every relay dial the page makes acquires from it (connect.ts). */
export const relayUpgrades = new DialBudget(RELAY_UPGRADES_PER_MINUTE);
