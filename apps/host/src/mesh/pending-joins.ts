import { JoinRefused } from "@doriface/mesh/join";
import type { UnaskedPass, UnaskedWay } from "../state/first-device.ts";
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
  /** The invite it came on, for the app that answers for itself: only for the invite it fetched. */
  readonly invite?: string | undefined;
}

export type JoinDecision = "approved" | "denied" | "expired";

/** Offer completion also covers automatic machine joins, which have no pending comparison. */
type AdmittedJoin = Pick<PendingJoin, "name" | "hostId" | "expiresAt">;

/** What the terminal that opened an offer hears: a device to answer for, or one whose app cannot wait for an answer. */
export type Asking = { readonly join: ShownJoin } | { readonly outdated: string };

/** A request as this host shows it anywhere: its digits stay here, because the owner types what the joining side shows. */
export type ShownJoin = Omit<PendingJoin, "code" | "invite">;
export function shownJoin(join: PendingJoin): ShownJoin {
  const { code: _code, invite: _invite, ...shown } = join;
  return shown;
}

/** The owner typed other digits than the joining side shows; with no try left the request has ended. */
export class WrongDigits extends JoinRefused {
  readonly triesLeft: number;

  constructor(triesLeft: number) {
    super(`the code does not match, ${triesLeft === 0 ? "and the request ended" : `${triesLeft} tries left`}`);
    this.triesLeft = triesLeft;
  }
}

/** How many times an owner may mistype the digits: the last wrong try ends the request. */
const TRIES = 3;

interface Waiting {
  join: PendingJoin;
  approved: boolean;
  /** Wrong digits typed so far. */
  wrong: number;
  readonly decided: PromiseWithResolvers<JoinDecision>;
  readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * The pending joins of this host, in memory only: they die with the offer or the host (section 10.1). The inviting
 * member approves or denies each one, on its terminal or through `mesh-approve`. A machine that comes in without a question
 * never waits here.
 */
export class PendingJoins {
  readonly #waiting = new Map<string, Waiting>();
  readonly #watchers = new Set<(join: PendingJoin) => void>();
  readonly #admitted = new Set<(join: AdmittedJoin) => void>();
  readonly #outdated = new Set<(name: string) => void>();
  readonly #changed = new Set<() => void>();
  #auto: { readonly way: UnaskedWay; readonly until: number } | undefined;

  /** The open offer has a pass until `until`: its machine may come in without a question; without a pass, none may. */
  setAuto(pass?: UnaskedPass, until = 0): void {
    this.#auto = pass === undefined ? undefined : { way: pass.way, until };
  }

  /** The way the open offer's machine may come in without a question, which its claim decides again; undefined for none. */
  auto(now = Date.now()): UnaskedWay | undefined {
    return this.#auto !== undefined && now < this.#auto.until ? this.#auto.way : undefined;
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
      approved: false,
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
    if (code.replaceAll(/\D/g, "") !== waiting.join.code.replaceAll(" ", "")) {
      const left = TRIES - ++waiting.wrong;
      if (left === 0) this.#settle(nonce, "denied");
      throw new WrongDigits(left);
    }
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
      const joined = this.next(AbortSignal.any([signal, ended.signal])).then((join) => ({ join: shownJoin(join) }));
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
