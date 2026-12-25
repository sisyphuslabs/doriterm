import type { Clock } from "./clock.ts";
import { DIAL_LIMITS } from "./dial-policy.ts";

/** Why an add was refused: the member was not reached, the dial budget was full, or this host still settled. */
export type AddWait = "reach" | "budget" | "settle";

/**
 * Members whose add failed with herdr's retryable kinds, on section 8.2's probe backoff: retried 30 s later, doubling
 * to 15 minutes, or at once on the member's presence. An add refused for the dial budget is retried on the policy's
 * budget event alone, the moment the tokens it needs are free (section 8.2): it says nothing about the member, so it
 * neither waits on nor adds to that backoff. One refused while this host settles after its own return says nothing about
 * the member either: it is retried when the settle ends, or after the first wait if that is never heard. `fire` runs when
 * one is due; a member that is added, leaves the view or the host stops is cleared.
 */
export class ProbeBackoff {
  readonly #clock: Clock;
  readonly #fire: () => void;
  /** Wakes received during the current member attempt, before its RPC refusal has arrived. */
  readonly #during = new Map<string, { budget: boolean; present: boolean; settled: boolean }>();
  readonly #retries = new Map<
    string,
    {
      readonly attempts: number;
      readonly until: number;
      readonly due: boolean;
      readonly why: AddWait;
      readonly cancel: () => void;
    }
  >();

  constructor(clock: Clock, fire: () => void) {
    this.#clock = clock;
    this.#fire = fire;
  }

  begin(hostId: string): void {
    this.#during.set(hostId, { budget: false, present: false, settled: false });
  }

  /** The member's add was refused. */
  later(hostId: string, why: AddWait = "reach"): void {
    const previous = this.#retries.get(hostId);
    previous?.cancel();
    const during = this.#during.get(hostId);
    this.#during.delete(hostId);
    const now = this.#clock.now();
    if (why === "budget") {
      // Only the policy's budget event releases it; a timer alone would dial a still-full budget. One that arrived
      // while this attempt was in flight already said the tokens are free.
      const due = during?.budget === true;
      const cancel = due ? this.#clock.after(0, this.#fire) : () => {};
      this.#retries.set(hostId, { attempts: previous?.attempts ?? 0, until: now, due, why, cancel });
      return;
    }
    const settle = why === "settle";
    const attempts = (previous?.attempts ?? 0) + (settle ? 0 : 1);
    // A wake seen while this attempt was in flight is newer than what it failed on: retry at once.
    const woken = during?.present === true || (settle && during?.settled === true);
    const doubled = settle ? 1 : 2 ** (attempts - 1);
    const wait = woken ? 0 : Math.min(DIAL_LIMITS.probeFirstMs * doubled, DIAL_LIMITS.probeMaxMs);
    const cancel = this.#clock.after(wait, this.#fire);
    this.#retries.set(hostId, { attempts, until: now + wait, due: true, why, cancel });
  }

  /**
   * Every reconcile source observes the member's wait, a view change and another member's retry among them; only the
   * member's presence ends its wait early (`present`) or the settle's end (`settled`), and only the budget event a
   * budget wait.
   */
  ready(hostId: string): boolean {
    const retry = this.#retries.get(hostId);
    return retry === undefined || (retry.due && this.#clock.now() >= retry.until);
  }

  /** The policy's token-availability event: it releases a budget wait, and nothing else does. */
  budgetAvailable(hostId: string): void {
    const during = this.#during.get(hostId);
    if (during !== undefined) {
      during.budget = true;
      return;
    }
    const retry = this.#retries.get(hostId);
    if (retry === undefined || retry.due) return;
    this.#retries.set(hostId, { ...retry, due: true });
  }

  /**
   * The member showed presence (an authenticated session from it): it is reachable now, so a retry a reachability
   * refusal armed is due at once, as section 8.2 redials a 4404 member on presence. The attempt count stays, so a member
   * that is present but still refused keeps doubling its timer; a budget wait is left to the budget's own event.
   */
  present(hostId: string): void {
    const during = this.#during.get(hostId);
    if (during !== undefined) {
      during.present = true;
      return;
    }
    if (this.#retries.get(hostId)?.why !== "budget") this.#release(hostId);
  }

  /** This host's settle ended: an add it refused is due at once, and nothing else is. */
  settled(hostId: string): void {
    const during = this.#during.get(hostId);
    if (during !== undefined) {
      during.settled = true;
      return;
    }
    if (this.#retries.get(hostId)?.why === "settle") this.#release(hostId);
  }

  #release(hostId: string): void {
    const retry = this.#retries.get(hostId);
    if (retry === undefined) return;
    retry.cancel();
    this.#retries.set(hostId, { ...retry, until: this.#clock.now(), due: true, cancel: () => {} });
  }

  clear(hostId: string): void {
    this.#retries.get(hostId)?.cancel();
    this.#retries.delete(hostId);
    this.#during.delete(hostId);
  }

  /** Clears every member that `keep` rejects (all of them when it is omitted). */
  clearExcept(keep: (hostId: string) => boolean = () => false): void {
    for (const hostId of this.#retries.keys()) if (!keep(hostId)) this.clear(hostId);
    for (const hostId of this.#during.keys()) if (!keep(hostId)) this.#during.delete(hostId);
  }
}
