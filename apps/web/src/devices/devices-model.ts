import { type HostInfo, type MachineView, systemName } from "@doriface/protocol";
import type { DesktopPairedDevice } from "../desktop/pair-bridge.ts";
import { meshLineHostId } from "../mesh/groups.ts";
import { describeProblem, type Problem } from "../problems/problem.ts";
import type { MachineEntry } from "../roster/machine-entries.ts";
import { formatAge } from "../workspace/model.ts";
import { COUNTING, type ShownCount } from "./machine-counts.ts";

/** hc's four machine states, the only ones the hub shows (design, Devices hub: "a fifth state the SDK cannot report"). */
export type MachineStateName = "connected" | "connecting" | "needs_login" | "unreachable";

const STATES: ReadonlySet<string> = new Set(["connected", "connecting", "needs_login", "unreachable"]);

/** hc's word for a machine, read strictly: an unknown word is shown as connecting, never as a fifth state. */
const isMachineState = (state: string): state is MachineStateName => STATES.has(state);

export const machineStateOf = (state: string): MachineStateName => (isMachineState(state) ? state : "connecting");

/** "2h ago", "3 days ago", or "just now" under a minute (mockup 04). */
export function ago(sinceMs: number, nowMs: number): string {
  const age = formatAge(sinceMs, nowMs);
  if (age === "<1m") return "just now";
  if (!age.endsWith("d")) return `${age} ago`;
  const days = Number(age.slice(0, -1));
  return `${plural(days, "day")} ago`;
}

/** A connected machine's 1-minute load, when its core reports one (hc does not yet: the row then counts its spaces). */
function loadOf(view: MachineView | undefined): number | undefined {
  const load: unknown = view === undefined ? undefined : Reflect.get(view, "load");
  return typeof load === "number" && Number.isFinite(load) ? load : undefined;
}

/** A line hc reaches through `doriface-host connect` goes over the relay (the mesh's own form, quoted path or not). */
const RELAY_LINE = /(^|[\\/'"\s])doriface-host(\.exe)?['"]?\s+connect\b/;

export const STATE_LABEL: Readonly<Record<MachineStateName, string>> = {
  connected: "Connected",
  connecting: "Connecting",
  needs_login: "Needs login",
  unreachable: "Unreachable",
};

/** The badge tone for each state: connected reads done, connecting working, a login blocked, unreachable quiet. */
export const STATE_TONE: Readonly<Record<MachineStateName, "done" | "working" | "blocked" | "neutral">> = {
  connected: "done",
  connecting: "working",
  needs_login: "blocked",
  unreachable: "neutral",
};

/** The one action a machine row offers, by its state. */
export type MachineAction = "open" | "wait" | "sign-in" | "retry";

export const ACTION_OF: Readonly<Record<MachineStateName, MachineAction>> = {
  connected: "open",
  connecting: "wait",
  needs_login: "sign-in",
  unreachable: "retry",
};

export interface MachineRow {
  readonly id: string;
  /** The name hc uses for it (`build-box` in `build-box/t3`); null for this machine. */
  readonly machine: string | null;
  readonly name: string;
  readonly local: boolean;
  readonly state: MachineStateName;
  /** Its system and architecture as its host last said, then how it is reached (via relay, ssh) or when it was last seen. */
  readonly subline: string;
  /** The count of its live terminals and spaces when connected (COUNTING until one is known), else what its state means. */
  readonly detail: string;
  readonly action: MachineAction;
  /** The key of its first space, which Open selects; undefined when it has none yet (Open starts a terminal there). */
  readonly space: string | undefined;
  /** How this window reaches it; the map groups and labels its link by this. */
  readonly route: MachineRoute;
  /** Its live terminals, when counted: the map draws a connected machine with any as "in use". */
  readonly terminals: number | undefined;
  /** Its 1-minute load, when its core reports one. */
  readonly load: number | undefined;
  /** Why it is not connected, in the shared standard (#3439): hc's raw `why` lives only in its details. */
  readonly problem: Problem | undefined;
  /** The mesh member its line dials (a hostId), which Disconnect revokes; undefined for a machine added by hand. */
  readonly member: string | undefined;
}

/** This machine; a relay line; ssh; or a provider's own command, which the hub does not name. */
export type MachineRoute = "local" | "relay" | "ssh" | "other";

export const ROUTE_LABEL: Readonly<Record<MachineRoute, string>> = {
  local: "this machine",
  relay: "via relay",
  ssh: "ssh",
  other: "",
};

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

/** How a machine is reached: over the relay or ssh; any other line (a provider's command) is "other". */
function routeOf(entry: MachineEntry, view: MachineView | undefined): MachineRoute {
  if (entry.local) return "local";
  if (view === undefined) return "other";
  if (view.via === true) return RELAY_LINE.test(view.target) ? "relay" : "other";
  return view.target === "" ? "relay" : "ssh";
}

const hcVersionOf = (view: MachineView | undefined): string | undefined =>
  view === undefined || view.version === ""
    ? undefined
    : view.version.startsWith("hc ")
      ? view.version
      : `hc ${view.version}`;

/** "Linux · x86_64 · via relay"; an unreachable machine says when it was last seen in place of its route. */
function sublineOf(
  entry: MachineEntry,
  view: MachineView | undefined,
  info: HostInfo | undefined,
  state: MachineStateName,
  now: number,
): string {
  const os = info === undefined ? undefined : systemName(info);
  const arch = info?.arch;
  if (entry.local) return ["This machine", os].filter((part) => part !== undefined).join(" · ");
  const seen =
    state === "unreachable" && typeof view?.since_ms === "number" ? `last seen ${ago(view.since_ms, now)}` : undefined;
  // With no word from its host, the row keeps what hc says: the hc version it last saw there.
  const version = info === undefined && seen === undefined ? hcVersionOf(view) : undefined;
  return [os, arch, seen ?? ROUTE_LABEL[routeOf(entry, view)], version]
    .filter((part) => part !== undefined && part !== "")
    .join(" · ");
}

const DETAIL_BY_STATE: Readonly<Record<Exclude<MachineStateName, "connected">, string>> = {
  connecting: "Reaching it now",
  needs_login: "Sign in to reach it",
  unreachable: "Asleep or offline",
};

/** "2 terminals · 3 spaces" (or · load, when hc gives it), leaving out a count not known yet; nothing known: COUNTING. */
function countedDetail(count: Partial<Pick<ShownCount, "spaces" | "terminals">> | undefined, load: number | undefined) {
  const parts = [
    count?.terminals === undefined ? undefined : plural(count.terminals, "terminal"),
    load !== undefined
      ? `load ${load.toFixed(1)}`
      : count?.spaces === undefined
        ? undefined
        : plural(count.spaces, "space"),
  ].filter((part) => part !== undefined);
  return parts.length === 0 ? COUNTING : parts.join(" · ");
}

/**
 * Machine rows in the order the sidebar lists them (`entries`), this machine first. `cutOff` says why this page reaches
 * no machine now: each then reads connecting, with that reason, and Open still shows the space this page holds.
 */
export function machineRows(
  entries: readonly MachineEntry[],
  views: readonly MachineView[],
  counts: ReadonlyMap<string | null, Pick<ShownCount, "spaces" | "terminals" | "first">>,
  now: number,
  hostOf: (machine: string | null) => HostInfo | undefined = () => undefined,
  cutOff: string | null = null,
): MachineRow[] {
  return entries.map((entry) => {
    const machine = entry.local ? null : entry.name;
    const view = entry.local ? undefined : views.find((each) => each.name === entry.name);
    const heard = machineStateOf(entry.state);
    const state = cutOff === null ? heard : "connecting";
    const count = counts.get(machine);
    const load = loadOf(view);
    const why = view?.why ?? null;
    const problem =
      cutOff !== null || state === "connected" || why === null || why === ""
        ? undefined
        : describeProblem({
            why,
            now,
            since: typeof view?.since_ms === "number" ? view.since_ms : undefined,
            facts: [
              ["Machine", entry.name],
              ["Version", view?.version ?? null],
            ],
          });
    const detail =
      cutOff !== null
        ? cutOff
        : state === "connected"
          ? countedDetail(count, load)
          : state === "unreachable" && problem !== undefined
            ? problem.summary
            : DETAIL_BY_STATE[state];
    return {
      id: entry.id,
      machine,
      name: entry.name,
      local: entry.local,
      state,
      subline: sublineOf(entry, view, hostOf(machine), state, now),
      detail,
      action: ACTION_OF[heard],
      space: count?.first,
      route: routeOf(entry, view),
      terminals: count?.terminals,
      load,
      problem,
      member: view === undefined ? undefined : meshLineHostId(view),
    };
  });
}

/** The sidebar entry's count: the machines that answer now, out of all listed; none while this page is cut off. */
export function reachableMachines(
  entries: readonly MachineEntry[],
  cutOff: string | null,
): {
  readonly value: number;
  readonly spoken: string;
} {
  const value = cutOff === null ? entries.filter((entry) => entry.state === "connected").length : 0;
  return { value, spoken: `${value} of ${entries.length} machines reachable` };
}

/** A paired device's chip: whether it holds a session now, or "paired" when its host does not say. */
export type DeviceStateName = "online" | "idle" | "paired";

export const DEVICE_STATE_LABEL: Readonly<Record<DeviceStateName, string>> = {
  online: "Online",
  idle: "Idle",
  paired: "Paired",
};

/** A device on now reads done; idle and paired stay quiet. */
export const DEVICE_STATE_TONE: Readonly<Record<DeviceStateName, "done" | "neutral">> = {
  online: "done",
  idle: "neutral",
  paired: "neutral",
};

const ACCESS_LABEL = { control: "Can type into lanes", read: "Read only" } as const;

export interface DeviceRow {
  readonly id: string;
  readonly name: string;
  /** "Safari · paired 3 days ago", or "app.doriterm.com · Chrome" for a browser that names its origin. */
  readonly subline: string;
  /** What it may do here; empty when its host does not say. */
  readonly detail: string;
  readonly state: DeviceStateName;
  readonly browser: boolean;
}

/** Paired phones and browsers: what they run in, when they paired, what they may do and whether they are on now. */
export function deviceRows(devices: readonly DesktopPairedDevice[], now: number): DeviceRow[] {
  return devices.map((device) => {
    const at = Date.parse(device.pairedAt);
    const when = Number.isNaN(at) ? undefined : `paired ${ago(at, now)}`;
    const parts = device.origin === undefined ? [device.client ?? device.id, when] : [device.origin, device.client];
    return {
      id: device.id,
      name: device.name,
      subline: parts.filter((part) => part !== undefined).join(" · "),
      detail: device.access === undefined ? "" : ACCESS_LABEL[device.access],
      state: device.online === undefined ? "paired" : device.online ? "online" : "idle",
      browser: device.origin !== undefined || /browser|chrome|safari|firefox/i.test(device.name),
    };
  });
}
