import type { MachineView } from "@doriface/protocol";
import type { DesktopPairedDevice } from "../desktop/pair-bridge.ts";
import type { MachineEntry } from "../workspace/machines.ts";
import { formatAge, type ListedSpace } from "../workspace/model.ts";

/** hc's four machine states, the only ones the hub shows (design, Devices hub: "a fifth state the SDK cannot report"). */
export type MachineStateName = "connected" | "connecting" | "needs_login" | "unreachable";

const STATES: ReadonlySet<string> = new Set(["connected", "connecting", "needs_login", "unreachable"]);

/** hc's word for a machine, read strictly: an unknown word is shown as connecting, never as a fifth state. */
const isMachineState = (state: string): state is MachineStateName => STATES.has(state);

export const machineStateOf = (state: string): MachineStateName => (isMachineState(state) ? state : "connecting");

/** "2h ago", or "just now" under a minute. */
export function ago(sinceMs: number, nowMs: number): string {
  const age = formatAge(sinceMs, nowMs);
  return age === "<1m" ? "just now" : `${age} ago`;
}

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
  /** What hc says about how it is reached: this machine, an ssh target, a command, or the version alone. */
  readonly subline: string;
  /** The count of its live terminals and spaces when connected, else what its state means for the person. */
  readonly detail: string;
  readonly action: MachineAction;
  /** The key of its first space, which Open selects; undefined when it has none yet (Open starts a terminal there). */
  readonly space: string | undefined;
}

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

function routeOf(view: MachineView | undefined): string {
  if (view === undefined) return "";
  if (view.via === true) return "via command";
  return view.target === "" ? "via relay" : "ssh";
}

function sublineOf(entry: MachineEntry, view: MachineView | undefined, state: MachineStateName, now: number): string {
  if (entry.local) return "This machine";
  const parts = [routeOf(view)];
  if (state === "unreachable" && typeof view?.since_ms === "number") parts.push(`last seen ${ago(view.since_ms, now)}`);
  else if (view !== undefined && view.version !== "")
    parts.push(view.version.startsWith("hc ") ? view.version : `hc ${view.version}`);
  return parts.filter((part) => part !== "").join(" · ");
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
): MachineRow[] {
  return entries.map((entry) => {
    const machine = entry.local ? null : entry.name;
    const view = entry.local ? undefined : views.find((each) => each.name === entry.name);
    const state = machineStateOf(entry.state);
    const count = counts.get(machine);
    const detail =
      state === "connected"
        ? `${plural(count?.terminals ?? 0, "terminal")} · ${plural(count?.spaces ?? 0, "space")}`
        : DETAIL_BY_STATE[state];
    return {
      id: entry.id,
      machine,
      name: entry.name,
      local: entry.local,
      state,
      subline: sublineOf(entry, view, state, now),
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

export interface DeviceRow {
  readonly id: string;
  readonly name: string;
  readonly subline: string;
}

/** Paired phones and browsers: their name, short id and when they paired. */
export function deviceRows(devices: readonly DesktopPairedDevice[], now: number): DeviceRow[] {
  return devices.map((device) => {
    const at = Date.parse(device.pairedAt);
    const when = Number.isNaN(at) ? "" : ` · paired ${ago(at, now)}`;
    return { id: device.id, name: device.name, subline: `${device.id}${when}` };
  });
}
