import { HC_VERSION_FLOOR, meetsHcFloor, type MachineView } from "@doriface/protocol";
import { offlineReason, stateReason } from "./machine-state.ts";

/** What to tell a person about an added machine that needs them: what happened, then why and what to do. */
export interface MachineCause {
  readonly title: string;
  readonly detail: string;
  /** A dial now cannot help (its core must be updated there first), so no Retry is offered beside it. */
  readonly retryless?: true;
  /** No refusal names a cause: the machine is simply out of reach, so its pane says what still runs there instead. */
  readonly unexplained?: true;
  /**
   * Only a person can bring it back (a login, a pairing, a host to start, a core to update): its terminals' panes say
   * so in place. Any other cause hc redials past by itself, and the panes keep the screens they had meanwhile.
   */
  readonly needsPerson?: true;
}

const KEEPS_TRYING = "Doriterm keeps trying to reach it.";

/** The refusals no redial gets past: a person has to pair again, start a host, or add the machine again. */
const PERSON_CODES: ReadonlySet<number> = new Set([4400, 4401, 4403]);

/**
 * A refusal by its close code, whichever dialer printed it: `doriface-host connect` (apps/host/src/connect/dial.ts) and
 * a mesh line (apps/host/src/mesh/line-grants.ts) refuse the same failure with the same code, so it reads the same.
 */
const BY_CODE: Readonly<Record<number, (name: string) => string>> = {
  4400: (name) => `${name}'s identity changed since it was paired. Pair them again before you trust it.`,
  4401: (name) => `${name} no longer knows this machine. Pair them again with doriface-host connect.`,
  4403: (name) => `${name}'s identity changed since it was paired. Pair them again before you trust it.`,
  4404: (name) => `doriface-host isn't running on ${name}, or it lost its connection. Start it there. ${KEEPS_TRYING}`,
  4408: (name) => `${name} didn't answer in time. It may be asleep or on a slow network. ${KEEPS_TRYING}`,
  4429: () => "There were too many attempts in a short time. Wait a minute, then try again.",
};

/**
 * The code in hc's `why`: `(4404)` from doriface-host connect, `(4404 ×2)` from a mesh member the host holds back, and
 * `closed with 4404` from a mesh line's relay socket.
 */
const CODE = /\((4\d{3})\b|closed with (4\d{3})\b/;

/** A mesh line's refusals whose words carry no code (apps/host/src/mesh/line-grants.ts, connect/mesh-bridge.ts). */
const LINE_CAUSES: readonly {
  readonly match: RegExp;
  readonly detail: (name: string) => string;
  readonly needsPerson?: true;
}[] = [
  {
    match: /not a member of this mesh|revoked from the mesh/,
    detail: (name) => `${name} is no longer in this mesh. Add it to the mesh again to use it here.`,
    needsPerson: true,
  },
  {
    match: /the mesh settles/,
    detail: (name) =>
      `This machine just reconnected and waits a few seconds before it reaches ${name}. ${KEEPS_TRYING}`,
  },
  {
    match: /waiting for the dial budget/,
    detail: (name) => `This machine is spacing out its attempts to reach ${name}. ${KEEPS_TRYING}`,
  },
  {
    match: /keeps no relay uplink/,
    detail: (name) => `This machine has no relay connection, so it can't reach ${name}. Check its doriface-host.`,
    needsPerson: true,
  },
  {
    match: /doriface-host is not running/,
    detail: (name) => `doriface-host isn't running on this machine, so it can't reach ${name}. Start it here.`,
    needsPerson: true,
  },
];

function knownCause(name: string, why: string): { readonly detail: string; readonly needsPerson: boolean } | undefined {
  const line = LINE_CAUSES.find((cause) => cause.match.test(why));
  if (line !== undefined) return { detail: line.detail(name), needsPerson: line.needsPerson === true };
  const code = CODE.exec(why);
  const value = code === null ? undefined : Number(code[1] ?? code[2]);
  const detail = value === undefined ? undefined : BY_CODE[value]?.(name);
  return detail === undefined || value === undefined ? undefined : { detail, needsPerson: PERSON_CODES.has(value) };
}

/**
 * An added machine whose herdr-core is below the floor the connected core is held to (#2285): its terminals would fail at
 * their first call. The words are the connected host's (`hostFailure`, connection/host-failure.ts) with the machine
 * named, so either side reads the same. A version hc has not reported, or one with no number, is not judged.
 */
function coreTooOld(name: string, version: string | undefined): MachineCause | undefined {
  const bare = version?.replace(/^hc /, "");
  if (bare === undefined || !/^\d+\.\d+/.test(bare) || meetsHcFloor(bare)) return undefined;
  return {
    title: `${name} needs a newer herdr-core`,
    detail: `${name}'s herdr-core is ${bare}, and Doriterm needs ${HC_VERSION_FLOOR} or newer. Run doriface-host --install-hc on that computer.`,
    retryless: true,
    needsPerson: true,
  };
}

/**
 * Plain words for a machine's state and hc's `why`; undefined while it is connected, unless its core is too old to use.
 * The version is hc's "when last seen", so it is judged only while the line is up: on a machine that is not connected it
 * may be stale, and the line's own cause (a login, a pairing, a host not running) is the one the person can act on.
 */
export function machineCause(
  view: Pick<MachineView, "name" | "state" | "why"> & { readonly version?: string | undefined },
): MachineCause | undefined {
  const { name, state } = view;
  if (state === "connected") return coreTooOld(name, view.version);
  if (state === "reconnecting") {
    return { title: `Reconnecting to ${name}`, detail: `${stateReason(state, name)}; try again once it is back.` };
  }
  if (state === "connecting") return { title: stateReason(state, name), detail: `${name} is being reached now.` };
  if (state === "needs_login") {
    const detail = `It turned down this machine's login. Run hc machine login ${name} here, then try again.`;
    return { title: stateReason(state, name), detail, needsPerson: true };
  }
  const known = knownCause(name, view.why ?? "");
  if (known !== undefined)
    return { title: offlineReason(name), detail: known.detail, ...(known.needsPerson ? { needsPerson: true } : {}) };
  const fallback = `${name} isn't answering. Check that it's on and reachable from here. ${KEEPS_TRYING}`;
  return { title: offlineReason(name), detail: fallback, unexplained: true };
}
