import { jittered, SLOWEST_REDIAL_MS } from "@doriface/relay-client";

/**
 * The first second is retried every 250 ms, whether the ladder starts over (a link that had been up) or goes on from its
 * second step (a link that had just opened), so a link back from a sub-second blip reconnects before anything is said
 * (#2904).
 */
export const BACKOFF_MS = [250, 250, 250, 500, 1_000, 2_000, 5_000, 10_000] as const;

/**
 * The selected machine after 4404 HostOffline (#3584). The relay holds a dial for 5 s while a host redials, so a 4404 says
 * the host has been gone longer than a blip: each 4404 in a row waits longer, up to a minute, instead of 10 s forever.
 * The page coming back, focus, the network, selection and a peer's presence still dial at once (`retryNow()`).
 */
export const HOST_OFFLINE_BACKOFF_MS = [5_000, 10_000, 20_000, 40_000, 60_000] as const;

/**
 * Progressive backoff for unselected mesh members answering 4404 HostOffline: 30 s -> 60 s -> 120 s instead of pounding
 * the relay every 10 s while nobody is viewing that machine. Selecting the machine or hearing an online peer's presence
 * wakes it immediately (0 ms) via `retryNow()`.
 */
export const BACKGROUND_OFFLINE_BACKOFF_MS = [30_000, 60_000, SLOWEST_REDIAL_MS] as const;

export interface DelayFacts {
  /** The attempt the wait comes before; it walks {@link BACKOFF_MS} for every failure but 4404. */
  readonly attempt: number;
  readonly hostOffline: boolean;
  readonly selected: boolean;
  /** 4404s in a row, this one included; it walks the offline ladders. */
  readonly offlineStreak: number;
  readonly random: () => number;
}

/** How long to wait before the next attempt: an offline host's wait is jittered so clients do not redial in step. */
export function reconnectDelay({ attempt, hostOffline, selected, offlineStreak, random }: DelayFacts): number {
  if (!hostOffline) return BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)] ?? 10_000;
  const ladder = selected ? HOST_OFFLINE_BACKOFF_MS : BACKGROUND_OFFLINE_BACKOFF_MS;
  const step = ladder[Math.min(Math.max(0, offlineStreak - 1), ladder.length - 1)] ?? ladder[0];
  return jittered(step, random);
}
