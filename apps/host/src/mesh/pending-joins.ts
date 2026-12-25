import { JoinRefused } from "@doriface/mesh/join";
import type { Scope } from "../state/scopes.ts";

/** A join whose committed comparison waits for both people (CLEAR section 9). */
export interface PendingJoin {
  readonly nonce: string;
  readonly name: string;
  readonly hostId: string;
  readonly fingerprint: string;
  /** The joiner's Noise key, from its card. */
  readonly noisePub: string;
  /**
   * What it joins as: a card with no kind is a machine, which is all a version 1 card could mean. An `agent` and a
   * `device` join no mesh; they are paired with this host, for MCP only or as a phone or browser is.
   */
  readonly kind: "machine" | "client" | "agent" | "device";
  /** How a device's request came; its name is only what it calls itself. */
  readonly via?: "relay" | "lan" | undefined;
  /** Milliseconds since the epoch: the offer's expiry, which the pending join shares. */
  readonly expiresAt: number;
  readonly code: string;
  readonly joinerConfirmed: boolean;
  /** Set for a request that is paired for MCP only: what its sessions may do. */
  readonly mcp?: readonly Scope[] | undefined;
}

export type JoinDecision = "approved" | "denied" | "expired";

/** Offer completion also covers automatic machine joins, which have no pending comparison. */
type AdmittedJoin = Pick<PendingJoin, "name" | "hostId" | "expiresAt">;

/** What the terminal that opened an offer hears: a device to answer for, or one whose app cannot wait for an answer. */
export type Asking = { readonly join: Omit<PendingJoin, "code"> } | { readonly outdated: string };

/** A request as this host shows it: a device's digits stay here, because its owner types what the device shows. */
export type UncodedJoin = Omit<PendingJoin, "code"> & { readonly code?: string | undefined };
export function shownJoin(join: PendingJoin): UncodedJoin {
  if (join.kind !== "device") return join;
  const { code: _kept, ...shown } = join;
  return shown;
}

/** The owner typed other digits than the device shows; with no try left the request has ended. */
export class WrongDigits extends JoinRefused {
  readonly triesLeft: number;

  constructor(triesLeft: number) {
    super(`the code does not match, ${triesLeft === 0 ? "and the request ended" : `${triesLeft} tries left`}`);
    this.triesLeft = triesLeft;
  }
}

/** How many times an owner may mistype the digits of a device or agent: the last wrong try ends the request. */
const DEVICE_TRIES = 3;

interface Waiting {
  join: PendingJoin;
  approved: boolean;
  /** Wrong digits typed for a device so far. */
  wrong: number;
  readonly decided: PromiseWithResolvers<JoinDecision>;
  readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * The pending joins of this host, in memory only: they die with the offer or the host (section 10.1). The inviting
 * member approves or denies each one, on its terminal or through `mesh-approve`; `mesh pair --auto` approves without
 * asking until its offer expires.
 */
export class PendingJoins {
  readonly #waiting = new Map<string, Waiting>();
  readonly #watchers = new Set<(join: PendingJoin) => void>();
  readonly #admitted = new Set<(join: AdmittedJoin) => void>();
  readonly #outdated = new Set<(name: string) => void>();
  readonly #changed = new Set<() => void>();
  #autoUntil = 0;

  /** Approves every join until `until` (the `--auto` offer's expiry); 0 turns it off. */
  setAuto(until: number): void {
    this.#autoUntil = until;
  }

  isAuto(now = Date.now()): boolean {
    return now < this.#autoUntil;
  }

  ask(join: PendingJoin, now = Date.now()): Promise<JoinDecision> {
    if (!/^\d{3} \d{3}$/.test(join.code)) throw new JoinRefused("a pending join needs its join code");
    const existing = this.#waiting.get(join.nonce);
    if (existing !== undefined) return existing.decided.promise;
    if (now >= join.expiresAt) return Promise.resolve("expired");
    const decided = Promise.withResolvers<JoinDecision>();
    const timer = setTimeout(() => this.#settle(join.nonce, "expired"), join.expiresAt - now);
    this.#waiting.set(join.nonce, {
      join,
      decided,
      timer,
      wrong: 0,
      approved: join.kind === "machine" && this.isAuto(now),
    });
    const watchers = [...this.#watchers];
    this.#watchers.clear();
    for (const watcher of watchers) watcher(join);
    this.#change();
    return decided.promise;
  }

  /** Calls `listener` after each change of what waits here: a join asked, confirmed or decided. */
  onChange(listener: () => void): void {
    this.#changed.add(listener);
  }

  /** Calls `listener` after each admission is persisted; returns the unsubscribe. */
  onAdmitted(listener: (join: AdmittedJoin) => void): () => void {
    this.#admitted.add(listener);
    return () => {
      this.#admitted.delete(listener);
    };
  }

  /** A join was admitted (section 4.4): tells whoever follows the offer it came on. */
  admitted(join: AdmittedJoin): void {
    for (const listener of this.#admitted) listener(join);
  }

  /** Expires the pending join with this nonce: its session ended before anyone decided. */
  expire(nonce: string): boolean {
    return this.#settle(nonce, "expired");
  }

  /** Expires every pending join: the offer they came on was replaced, and they expire with it. */
  expireAll(): void {
    for (const nonce of this.#waiting.keys()) this.#settle(nonce, "expired");
  }

  /** Approves or denies the pending join with this nonce; false when there is none (decided, expired, unknown). */
  decide(nonce: string, approve: boolean, code?: string): boolean {
    const waiting = this.#waiting.get(nonce);
    if (waiting === undefined) return false;
    if (Date.now() >= waiting.join.expiresAt) {
      this.#settle(nonce, "expired");
      return false;
    }
    if (!approve) return this.#settle(nonce, "denied");
    if (code === undefined) throw new JoinRefused("update this client to approve");
    const paired = waiting.join.kind === "device" || waiting.join.kind === "agent";
    if (paired && code.replaceAll(/\D/g, "") !== waiting.join.code.replaceAll(" ", "")) {
      const left = DEVICE_TRIES - ++waiting.wrong;
      if (left === 0) this.#settle(nonce, "denied");
      throw new WrongDigits(left);
    }
    if (!paired && code !== waiting.join.code) throw new JoinRefused("the approval code does not match this join");
    waiting.approved = true;
    if (waiting.join.joinerConfirmed) this.#settle(nonce, "approved");
    return true;
  }

  confirm(nonce: string): boolean {
    const waiting = this.#waiting.get(nonce);
    if (waiting === undefined) return false;
    if (Date.now() >= waiting.join.expiresAt) {
      this.#settle(nonce, "expired");
      return false;
    }
    waiting.join = { ...waiting.join, joinerConfirmed: true };
    if (waiting.approved) this.#settle(nonce, "approved");
    else this.#change();
    return true;
  }

  list(): readonly PendingJoin[] {
    return [...this.#waiting.values()].map((waiting) => waiting.join);
  }

  /**
   * The oldest pending join, or the next one asked; this is what a foreground `mesh pair` waits on. Rejects with the
   * signal's reason once it aborts (the control connection that asked closed), and stops watching then.
   */
  next(signal?: AbortSignal): Promise<PendingJoin> {
    const [first] = this.list();
    if (first !== undefined) return Promise.resolve(first);
    const { promise, resolve, reject } = Promise.withResolvers<PendingJoin>();
    const stop = (): void => {
      this.#watchers.delete(watcher);
      reject(signal?.reason);
    };
    const watcher = (join: PendingJoin): void => {
      signal?.removeEventListener("abort", stop);
      resolve(join);
    };
    if (signal?.aborted === true) stop();
    else {
      this.#watchers.add(watcher);
      signal?.addEventListener("abort", stop, { once: true });
    }
    return promise;
  }

  /** A device held the offer's secret, but its app cannot wait for the owner: it was sent away and the offer stays. */
  outdated(name: string): void {
    for (const listener of this.#outdated) listener(name);
  }

  /** As {@link next}, or the next device that was sent away because its app is too old. */
  async nextAsking(signal: AbortSignal): Promise<Asking> {
    const old = Promise.withResolvers<Asking>();
    const listener = (name: string): void => old.resolve({ outdated: name });
    const ended = new AbortController();
    this.#outdated.add(listener);
    try {
      const joined = this.next(AbortSignal.any([signal, ended.signal])).then(({ code: _kept, ...join }) => ({ join }));
      joined.catch(() => undefined);
      return await Promise.race([joined, old.promise]);
    } finally {
      this.#outdated.delete(listener);
      ended.abort();
    }
  }

  /** How many `next` calls wait for a join. */
  get watching(): number {
    return this.#watchers.size;
  }

  #settle(nonce: string, decision: JoinDecision): boolean {
    const waiting = this.#waiting.get(nonce);
    if (waiting === undefined) return false;
    this.#waiting.delete(nonce);
    clearTimeout(waiting.timer);
    waiting.decided.resolve(decision);
    this.#change();
    return true;
  }

  #change(): void {
    for (const listener of this.#changed) listener();
  }
}
