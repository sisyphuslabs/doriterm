import type { ConnectionSettings } from "../connection/settings.ts";
import type { HistoryGapCause } from "../terminal/history-gap-notice.ts";

export interface ConnectionNotice {
  /** The short words: a status bar item. */
  readonly label: string;
  /** The whole sentence: a tooltip, or the phone terminal's notice line. */
  readonly detail: string;
  /** Why it is not back yet, once that is known: a screen reader says it (HeardReason), while `detail` waits to be opened. */
  readonly why: string | null;
  /** Offline waits on the network, not on a timer: a still glyph, not a spinner. */
  readonly offline: boolean;
}

/**
 * The machine the workspace reconnects to, named while it reaches more than one (#2464): a paired member that drops is
 * said by name, and the view stays on it. One host has no other to be told apart from, so it is not named.
 */
export const reconnectingTo = (settings: Pick<ConnectionSettings, "members" | "hostName">): string =>
  settings.members.length > 1 ? settings.hostName : "";

/** Why what needs this page's own line waits: true from the drop on, whether it redials, is offline or gave up (#5085). */
export const notConnectedTo = (host: string): string => (host === "" ? "Not connected" : `Not connected to ${host}`);

/** The short words while the link is redialed: `Reconnecting to studio in 4 s`, or without a name or a countdown. */
export function reconnectingLabel(machine: string, seconds: number | null): string {
  const to = machine === "" ? "" : ` to ${machine}`;
  return seconds === null ? `Reconnecting${to}…` : `Reconnecting${to} in ${seconds} s`;
}

/** Connected is the open session's baseline only while no notice (Reconnecting, Offline) applies. */
export const showsConnected = (phase: string, notice: ConnectionNotice | null): boolean =>
  phase === "open" && notice === null;

export const GAP_LABEL: Record<HistoryGapCause, string> = {
  reconnect: "Output from while disconnected may be missing",
  stream: "Output from while the terminal reattached may be missing",
};
export const GAP_DETAIL: Record<HistoryGapCause, string> = {
  reconnect:
    "After the reconnect, output older than what could be read back from your host is not in this terminal's history.",
  stream:
    "The terminal's stream ended and it attached again: output older than what could be read back is not in its history.",
};

/** Why an action cannot run now, then what happens next, as one passage: `why` may end in a full stop or not. */
export function notNowText(why: string, next: string): string {
  return `${why.replace(/\.$/, "")}. ${next}`;
}
