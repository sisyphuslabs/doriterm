import type { Clock } from "./clock.ts";

/** The waits a member's gate runs on: section 8.2's probe backoff, and the reconnect grace before it (#2448). */
export interface GateLimits {
  readonly probeFirstMs: number;
  readonly probeMaxMs: number;
  readonly reconnectRetryMs: number;
  readonly reconnectGraceMs: number;
  /** A revoked member that answers but refuses the handshake waits this long for its revoke, doubling (#2449). */
  readonly refusedFirstMs: number;
  readonly refusedMaxMs: number;
  readonly fullFirstMs: number;
  readonly fullMaxMs: number;
}

export interface Gate {
  /**
   * A refused dial (4404, or a dial that failed) to a member that was reached says it is reconnecting, and offline
   * once that has lasted the grace; to a member never reached it says offline at once. A 4429 says the relay limited
   * this host. `refused` says a revoked member answered but refused the handshake, so its owed revoke waits for a later
   * try, when the gate's own backoff is due, that finds it taking this host again.
   */
  readonly cause: "reconnecting" | "offline" | "rate-limited" | "refused" | "full";
  /** In a row: refusals in the grace while reconnecting, refused handshakes while refused, probes missed offline. */
  readonly misses: number;
  readonly nextAt: number;
  /** When the last dial that set this gate failed: return from this host's own outage drops gates set during it. */
  readonly lastMissAt: number;
  /** When its probe was due by its own backoff, if another member's return brought `nextAt` forward (#5404). */
  readonly ownAt?: number;
}

/** The probes a gate has missed: a reconnecting member's refusals, or a revoked one's refused handshakes, are not. */
const probesMissed = (gate: Gate | undefined): number =>
  gate === undefined || gate.cause === "reconnecting" || gate.cause === "refused" || gate.cause === "full"
    ? 0
    : gate.misses;

/**
 * Each member's gate and what set it. A host's relay connection is cut now and then and is back in about a second
 * (#2448), so one refusal from a member that was reached is not an offline member: it is dialed again
 * `reconnectRetryMs` after that refusal and once more when `reconnectGraceMs` ends, and gated offline, on the probe
 * backoff, only when it still refuses then. A member never reached gets no grace, so a start with offline members
 * spends no dials on retries.
 */
export class MemberGates {
  readonly #clock: Clock;
  readonly #limits: GateLimits;
  readonly #onProbeDue: (member: string) => void;
  /** When a probe that one member's return brings forward is due, given the earliest time its last miss allows. */
  readonly #sooner: (from: number) => number;
  readonly #gates = new Map<string, Gate>();
  readonly #timers = new Map<string, () => void>();
  /** Each member's first miss since it was last reached: the evidence section 8.6's 7-day unreachable flag reads. */
  readonly #firstMiss = new Map<string, number>();
  /** Members a dial or a session reached and no dial has since found offline. */
  readonly #reached = new Set<string>();
  #stopped = false;

  constructor(
    clock: Clock,
    limits: GateLimits,
    onProbeDue: (member: string) => void,
    sooner = (from: number) => Math.max(clock.now(), from),
  ) {
    this.#clock = clock;
    this.#limits = limits;
    this.#onProbeDue = onProbeDue;
    this.#sooner = sooner;
  }

  get(member: string): Gate | undefined {
    return this.#gates.get(member);
  }

  /** Since when `member` has failed every dial, while that was not this host's own outage. */
  unreachableSince(member: string): number | undefined {
    return this.#firstMiss.get(member);
  }

  /**
   * `member` answered. When it was offline until now, whatever kept it away may have kept others away too, so their
   * probes come forward (#5404): a split between groups of hosts ends for all of them at once.
   */
  reached(member: string): void {
    const back = this.#gates.get(member)?.cause === "offline";
    this.#clearTimer(member);
    this.#gates.delete(member);
    this.#firstMiss.delete(member);
    this.#reached.add(member);
    if (back) this.#probeSooner();
  }

  /**
   * Every other offline member is probed soon, but never within the first probe wait of its last miss, so members that
   * come and go cost each one no more dials than a first probe does. Its misses stay: one that is still away waits longer.
   */
  #probeSooner(): void {
    for (const [member, gate] of this.#gates) {
      if (gate.cause !== "offline") continue;
      const nextAt = this.#sooner(gate.lastMissAt + this.#limits.probeFirstMs);
      if (nextAt < gate.nextAt) this.#set(member, { ...gate, nextAt, ownAt: gate.ownAt ?? gate.nextAt });
    }
  }

  /**
   * A dial to `member` was refused (4404) or failed. `grace` is false when the refusal itself says the member will not
   * take this host back in seconds (a 4401: it refuses this host as revoked), so it is gated offline at once (#2507).
   */
  missed(member: string, grace = true): void {
    const now = this.#clock.now();
    const gate = this.#gates.get(member);
    const first = this.#firstMiss.get(member) ?? now;
    this.#firstMiss.set(member, first);
    const graceEnd = first + this.#limits.reconnectGraceMs;
    // A 4429 says nothing about the member, so a rate-limit gate leaves the decision to whether it was reached (#2507).
    const reconnecting =
      gate === undefined || gate.cause === "rate-limited" || gate.cause === "full"
        ? this.#reached.has(member)
        : gate.cause === "reconnecting";
    if (grace && reconnecting && now < graceEnd) {
      const retrying = gate?.cause === "reconnecting";
      // A refusal before the pending retry keeps that retry: two dials refused at once still retry 2 s after (#2507).
      const nextAt = !retrying
        ? Math.min(now + this.#limits.reconnectRetryMs, graceEnd)
        : now < gate.nextAt
          ? gate.nextAt
          : graceEnd;
      this.#set(member, { cause: "reconnecting", misses: (retrying ? gate.misses : 0) + 1, nextAt, lastMissAt: now });
      return;
    }
    this.#reached.delete(member);
    const misses = probesMissed(gate);
    const wait = Math.min(this.#limits.probeFirstMs * 2 ** misses, this.#limits.probeMaxMs);
    this.#set(member, { cause: "offline", misses: misses + 1, nextAt: now + wait, lastMissAt: now });
  }

  /** The relay rate limited a dial to `member` (4429): it is tried again after the first probe wait. */
  rateLimited(member: string): void {
    const now = this.#clock.now();
    const misses = probesMissed(this.#gates.get(member));
    this.#set(member, { cause: "rate-limited", misses, nextAt: now + this.#limits.probeFirstMs, lastMissAt: now });
  }

  /** The member's host had no session to spare (#3488): it is up, so it is tried again soon, 5 s doubling to 20 s. */
  full(member: string): void {
    const now = this.#clock.now();
    const gate = this.#gates.get(member);
    const fulls = gate?.cause === "full" ? gate.misses : 0;
    const wait = Math.min(this.#limits.fullFirstMs * 2 ** fulls, this.#limits.fullMaxMs);
    this.#set(member, { cause: "full", misses: fulls + 1, nextAt: now + wait, lastMissAt: now });
  }

  /**
   * A revoked member answered and refused the handshake: gated on its own backoff, 1 h doubling to 6 h, and tried again
   * when that is due, since a revoked member shows no presence; presence, should it come, clears it (#2449).
   */
  refused(member: string): void {
    const now = this.#clock.now();
    const gate = this.#gates.get(member);
    const refusals = gate?.cause === "refused" ? gate.misses : 0;
    const wait = Math.min(this.#limits.refusedFirstMs * 2 ** refusals, this.#limits.refusedMaxMs);
    this.#reached.delete(member);
    this.#set(member, { cause: "refused", misses: refusals + 1, nextAt: now + wait, lastMissAt: now });
  }

  /** This host was itself offline since `downSince`: what its dials met meanwhile says nothing about the members. */
  forgetSince(downSince: number): void {
    for (const [member, gate] of this.#gates) {
      if (gate.lastMissAt >= downSince) {
        this.#clearTimer(member);
        this.#gates.delete(member);
      }
    }
    for (const [member, at] of this.#firstMiss) if (at >= downSince) this.#firstMiss.delete(member);
  }

  /** This host settles until `end`: a probe brought forward before that comes after it, or at its own time if that is earlier. */
  settling(end: number): void {
    const now = this.#clock.now();
    for (const [member, gate] of this.#gates) {
      if (gate.ownAt === undefined || gate.nextAt <= now || gate.nextAt >= end) continue;
      this.#set(member, { ...gate, nextAt: Math.min(gate.ownAt, this.#sooner(end)) });
    }
  }

  /** Cancels every pending probe timer and prevents future timers from being armed. */
  stop(): void {
    this.#stopped = true;
    for (const cancel of this.#timers.values()) cancel();
    this.#timers.clear();
  }

  #clearTimer(member: string): void {
    this.#timers.get(member)?.();
    this.#timers.delete(member);
  }

  #set(member: string, gate: Gate): void {
    this.#clearTimer(member);
    this.#gates.set(member, gate);
    if (this.#stopped) return;
    let fired = false;
    let cancel: (() => void) | undefined;
    cancel = this.#clock.after(gate.nextAt - this.#clock.now(), () => {
      fired = true;
      if (cancel !== undefined && this.#timers.get(member) === cancel) this.#timers.delete(member);
      if (!this.#stopped && this.#gates.get(member) === gate) this.#onProbeDue(member);
    });
    if (!fired) this.#timers.set(member, cancel);
  }
}
