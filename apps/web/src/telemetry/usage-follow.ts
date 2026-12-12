import type { ConnectionState } from "../connection/store.ts";
import type { PageSight } from "../connection/poll-while-visible.ts";
import { ActiveTime } from "./active-time.ts";
import { followUsageDays, type Schedule, type UsageDay } from "./usage-day.ts";
import type { SendEvent } from "./usage-events.ts";

/** The app's connections as the day's counts read them: the selected one's state, and every member's. */
export interface UsageConnections {
  readonly state: ConnectionState;
  subscribe(listener: () => void): () => void;
  entries(): readonly { readonly target: { readonly hostId: string }; readonly state: ConnectionState }[];
}

export interface UsageFollowDeps {
  readonly usage: UsageDay;
  /** Whether usage analytics is allowed; `subscribe` fires on each consent change. */
  readonly consent: { readonly allowed: () => boolean; subscribe(listener: () => void): () => void };
  readonly send: SendEvent;
  readonly connections: UsageConnections;
  readonly page?: PageSight | undefined;
  /** Consent was withdrawn: the other usage data this install keeps goes too. */
  readonly revoked?: (() => void) | undefined;
  readonly now?: () => number;
  readonly schedule?: Schedule;
}

/**
 * Keeps `omo.doriterm_usage_day` running for this app: sends the days that ended, credits foreground time with a live
 * session, notes each machine reached, and deletes the counts the moment consent is withdrawn.
 */
export function followUsage(deps: UsageFollowDeps): () => void {
  const { usage, consent, connections, page } = deps;
  const now = deps.now ?? Date.now;
  const active = new ActiveTime((ms, at) => usage.add("active_ms", ms, at), now);
  const flush = (): Promise<void> =>
    usage
      .flush((attributes) => deps.send("omo.doriterm_usage_day", attributes))
      .catch((error: unknown) => console.error(`telemetry usage day: ${String(error)}`));
  const follow = (): void => {
    // Only time with consent counts: a session opened before the choice is timed from the moment consent is given.
    active.set(consent.allowed() && page?.visibilityState !== "hidden" && connections.state.phase === "open");
    for (const entry of connections.entries()) {
      // The key stays on this device: the summary carries the count alone.
      if (entry.state.phase === "open") usage.reach(entry.target.hostId === "" ? "this-computer" : entry.target.hostId);
    }
  };
  const consentChanged = (): void => {
    if (consent.allowed()) {
      // A day that ended while the status was still being read goes out now.
      void flush();
      return follow();
    }
    active.set(false);
    usage.clear();
    deps.revoked?.();
  };
  const stopDays = followUsageDays(flush, now, deps.schedule, () => active.checkpoint());
  const stopConsent = consent.subscribe(consentChanged);
  const stopConnections = connections.subscribe(follow);
  page?.addEventListener("visibilitychange", follow);
  follow();
  return () => {
    active.set(false);
    stopDays();
    stopConsent();
    stopConnections();
    page?.removeEventListener("visibilitychange", follow);
  };
}
