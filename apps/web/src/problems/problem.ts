import { formatAge } from "../workspace/model.ts";

/** What went wrong, read from hc's `why`, a mesh line's reason or a dialer's refusal (#3439). */
export type Cause =
  | "offline"
  | "handshake"
  | "reconnecting"
  | "rate-limited"
  | "settling"
  | "budget"
  | "not-member"
  | "no-uplink"
  | "host-down"
  | "timeout"
  | "unpaired"
  | "identity"
  | "unknown";

const SUMMARY: Readonly<Record<Cause, string>> = {
  offline: "Offline",
  handshake: "Handshake refused",
  reconnecting: "Connection interrupted",
  "rate-limited": "Too many attempts",
  settling: "Reconnecting",
  budget: "Waiting to retry",
  "not-member": "No longer in this mesh",
  "no-uplink": "No relay connection",
  "host-down": "Doriterm host not running",
  timeout: "Not answering",
  unpaired: "Needs pairing again",
  identity: "Identity changed",
  unknown: "Not reachable",
};

/** No redial gets past these: a person pairs again, starts a host or adds the machine again. */
const NEEDS_PERSON: ReadonlySet<Cause> = new Set(["not-member", "no-uplink", "host-down", "unpaired", "identity"]);

/**
 * The words each dialer prints (apps/host/src/mesh/line-grants.ts, connect/dial.ts, connect/mesh-bridge.ts,
 * mesh/no-uplink.ts), checked before the close code: a rate-limited line also carries 4429, an offline one 4404.
 */
const WORDED: readonly (readonly [RegExp, Cause])[] = [
  [/not a member of this mesh|revoked from the mesh/, "not-member"],
  [/keeps no relay uplink/, "no-uplink"],
  [/doriface-host is not running/, "host-down"],
  [/the mesh settles/, "settling"],
  [/waiting for the dial budget/, "budget"],
  [/refused this host's handshake/, "handshake"],
  [/is reconnecting/, "reconnecting"],
  [/rate limiting/, "rate-limited"],
  [/is offline/, "offline"],
];

const BY_CODE: Readonly<Record<number, Cause>> = {
  4400: "identity",
  4401: "unpaired",
  4403: "identity",
  4404: "offline",
  4408: "timeout",
  4429: "rate-limited",
};

/** `(4404)` from doriface-host connect, `(4404 ×2)` from a held-back member, `closed with 4404` from a relay socket. */
const CODE = /\((4\d{3})\b|closed with (4\d{3})\b/;

/** The dialer's own countdown, `next try in 270 s`: used only when the status gives no time of its own. */
const NEXT_TRY = /next try in (\d+) s\b/;

export function causeOf(why: string): Cause {
  const worded = WORDED.find(([match]) => match.test(why));
  if (worded !== undefined) return worded[1];
  const code = CODE.exec(why);
  return (code === null ? undefined : BY_CODE[Number(code[1] ?? code[2])]) ?? "unknown";
}

/** "Retrying in 30s" under a minute, then in the age's own unit ("4m", "3h"); "Retrying now" once it is due. */
export function retryText(at: number, now: number): string {
  const ms = at - now;
  if (ms <= 0) return "Retrying now";
  const seconds = Math.ceil(ms / 1000);
  return seconds < 60 ? `Retrying in ${seconds}s` : `Retrying in ${formatAge(now, at)}`;
}

export interface ProblemInput {
  /** The raw words: hc's `why`, a line reason, an error message. Null or empty when nothing was said. */
  readonly why: string | null;
  readonly now: number;
  /** Since when it has been down (`unreachableSince`, hc's `since_ms`). */
  readonly since?: number | undefined;
  /** When it is tried again (a mesh gate's `nextProbeAt`); preferred over the countdown inside `why`. */
  readonly nextTryAt?: number | undefined;
  /** Diagnostics that go behind Details with the reason, each under its label; a null value is left out. */
  readonly facts?: readonly (readonly [string, string | null])[] | undefined;
}

/** One calm line for the row, and the raw words for a Details disclosure (null when there are none). */
export interface Problem {
  readonly summary: string;
  readonly details: string | null;
  readonly cause: Cause;
  readonly needsPerson: boolean;
}

function retryAt(input: ProblemInput, why: string): number | undefined {
  if (input.nextTryAt !== undefined) return input.nextTryAt;
  const seconds = NEXT_TRY.exec(why)?.[1];
  return seconds === undefined ? undefined : input.now + Number(seconds) * 1000;
}

/**
 * The standard every surface shows a failure with (#3439): no path, CLI flag, close code, id or second timer reaches the
 * summary; the raw words and the facts behind it go to the details, word for word, for a report.
 */
export function describeProblem(input: ProblemInput): Problem {
  const why = input.why?.trim() ?? "";
  const read = why === "" ? "offline" : causeOf(why);
  const cause: Cause = read === "unknown" && input.since !== undefined ? "offline" : read;
  const needsPerson = NEEDS_PERSON.has(cause);
  const age = input.since === undefined ? undefined : formatAge(input.since, input.now);
  const head =
    cause === "offline" && age !== undefined && age !== "<1m" ? `${SUMMARY[cause]} for ${age}` : SUMMARY[cause];
  const at = needsPerson ? undefined : retryAt(input, why);
  const summary = at === undefined ? head : `${head} · ${retryText(at, input.now)}`;
  const lines = [
    ...(why === "" ? [] : [`Reason: ${why}`]),
    ...(input.facts ?? []).flatMap(([label, value]) => (value === null || value === "" ? [] : [`${label}: ${value}`])),
  ];
  return { summary, details: lines.length === 0 ? null : lines.join("\n"), cause, needsPerson };
}
