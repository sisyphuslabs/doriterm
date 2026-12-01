import { type HostInfo, type MachineView, systemName } from "@doriface/protocol";
import type { DesktopPairedDevice } from "../desktop/pair-bridge.ts";
import type { MachineEntry } from "../workspace/machines.ts";
import { formatAge, type ListedSpace } from "../workspace/model.ts";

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
  /** The count of its live terminals and spaces when connected, else what its state means for the person. */
  readonly detail: string;
  readonly action: MachineAction;
  /** The key of its first space, which Open selects; undefined when it has none yet (Open starts a terminal there). */
  readonly space: string | undefined;
}

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

/** How a machine is reached, in a person's words: "via relay" or "ssh"; any other line (a provider's command) says nothing. */
function routeOf(view: MachineView | undefined): string {
  if (view === undefined) return "";
  if (view.via === true) return RELAY_LINE.test(view.target) ? "via relay" : "";
  return view.target === "" ? "via relay" : "ssh";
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
  return [os, arch, seen ?? routeOf(view), version].filter((part) => part !== undefined && part !== "").join(" · ");
}

const DETAIL_BY_STATE: Readonly<Record<Exclude<MachineStateName, "connected">, string>> = {
  connecting: "Reaching it now",
  needs_login: "Sign in to reach it",
  unreachable: "Asleep or offline",
};

/** What a connected machine's row counts: its spaces, and the live terminals their tabs show. */
export interface MachineCount {
  readonly spaces: number;
  readonly terminals: number;
  /** Its first space's key, in sidebar order. */
  readonly first: string | undefined;
}

/** Counts per machine (null: this machine) from the sidebar's spaces; `live` says whether a terminal runs now. */
export function machineCounts(
  spaces: readonly ListedSpace[],
  live: (address: string) => boolean,
): ReadonlyMap<string | null, MachineCount> {
  const counts = new Map<string | null, { spaces: number; terminals: Set<string>; first: string | undefined }>();
  for (const space of spaces) {
    const machine = space.machine ?? null;
    const count = counts.get(machine) ?? { spaces: 0, terminals: new Set<string>(), first: space.id };
    count.spaces += 1;
    for (const address of space.addresses) if (live(address)) count.terminals.add(address);
    counts.set(machine, count);
  }
  return new Map(
    [...counts].map(([machine, c]) => [machine, { spaces: c.spaces, terminals: c.terminals.size, first: c.first }]),
  );
}

/** Machine rows in the order the sidebar lists them (`entries`), this machine first. */
export function machineRows(
  entries: readonly MachineEntry[],
  views: readonly MachineView[],
  counts: ReadonlyMap<string | null, MachineCount>,
  now: number,
  hostOf: (machine: string | null) => HostInfo | undefined = () => undefined,
): MachineRow[] {
  return entries.map((entry) => {
    const machine = entry.local ? null : entry.name;
    const view = entry.local ? undefined : views.find((each) => each.name === entry.name);
    const state = machineStateOf(entry.state);
    const count = counts.get(machine);
    const load = loadOf(view);
    const terminals = plural(count?.terminals ?? 0, "terminal");
    const detail =
      state !== "connected"
        ? DETAIL_BY_STATE[state]
        : load === undefined
          ? `${terminals} · ${plural(count?.spaces ?? 0, "space")}`
          : `${terminals} · load ${load.toFixed(1)}`;
    return {
      id: entry.id,
      machine,
      name: entry.name,
      local: entry.local,
      state,
      subline: sublineOf(entry, view, hostOf(machine), state, now),
      detail,
      action: ACTION_OF[state],
      space: count?.first,
    };
  });
}

/** The sidebar entry's count: the machines that answer now, out of all listed. */
export function reachableMachines(entries: readonly MachineEntry[]): {
  readonly value: number;
  readonly spoken: string;
} {
  const value = entries.filter((entry) => entry.state === "connected").length;
  return { value, spoken: `${value} of ${entries.length} machines reachable` };
}

/** A paired device's chip: whether it holds a session now, or "paired" when its host does not say. */
export type DeviceStateName = "online" | "idle" | "paired";

export const DEVICE_STATE_LABEL: Readonly<Record<DeviceStateName, string>> = {
  online: "Online",
  idle: "Idle",
  paired: "Paired",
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
