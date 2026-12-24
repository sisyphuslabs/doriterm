import type { MachineView } from "@doriface/protocol";
import { machineCause } from "../roster/machine-cause.ts";
import { offlineReason, stateLabel } from "../roster/machine-state.ts";
import type { MachineEntry } from "../roster/machine-entries.ts";

export interface FilesMachine {
  readonly id: string;
  readonly name: string;
  /** null for this connection's local machine, else hc's machine name. */
  readonly on: string | null;
  readonly local: boolean;
  readonly state: string;
  readonly label: string;
  readonly connected: boolean;
  readonly alarm: boolean;
}

export interface MachineUnavailable {
  readonly kind: "connecting" | "reconnecting" | "needs_login" | "offline";
  readonly title: string;
  readonly detail: string;
  readonly retryable: boolean;
  readonly machine: string;
}

const isAlarm = (state: string): boolean => state === "unreachable" || state === "needs_login";

/**
 * Machines for the rail and chip selector in `useMachinesContext().entries` order (local first, added in same order).
 * While this page is `cutOff` none is drawn as connected: what was last read of them is no news.
 */
export function filesMachines(
  entries: readonly MachineEntry[],
  core: { readonly id: string; readonly name: string },
  currentOn: string | null,
  cutOff = false,
): readonly FilesMachine[] {
  const list: FilesMachine[] =
    entries.length > 0
      ? entries.map((entry) => ({
          id: entry.id,
          name: entry.name,
          on: entry.local ? null : entry.name,
          local: entry.local,
          state: entry.local ? "connected" : entry.state,
          label: entry.local ? "local" : cutOff ? "unknown" : stateLabel(entry.state),
          connected: !cutOff && (entry.local || entry.state === "connected"),
          alarm: !cutOff && !entry.local && isAlarm(entry.state),
        }))
      : [
          {
            id: "local",
            name: core.name || "local",
            on: null,
            local: true,
            state: "connected",
            label: "local",
            connected: !cutOff,
            alarm: false,
          },
        ];

  if (currentOn !== null && !list.some((machine) => machine.on === currentOn)) {
    list.push({
      id: `missing:${currentOn}`,
      name: currentOn,
      on: currentOn,
      local: false,
      state: "unreachable",
      label: stateLabel("unreachable"),
      connected: false,
      alarm: true,
    });
  }
  return list;
}

/**
 * Why a chosen machine cannot list files right now, or null when it is reachable.
 * Offline/reconnecting machines report their reason here instead of rendering an empty file tree.
 */
export function machineUnavailable(
  on: string | null,
  entries: readonly MachineEntry[],
  views: readonly MachineView[],
  machinesListed: boolean,
): MachineUnavailable | null {
  if (on === null) return null;

  const view = views.find((each) => each.name === on);
  const entry = entries.find((each) => !each.local && each.name === on);
  const state = view?.state ?? entry?.state;
  if (state === "connected") return null;

  if (view !== undefined) {
    const cause = machineCause(view);
    if (cause !== undefined) {
      const kind =
        view.state === "connecting"
          ? "connecting"
          : view.state === "reconnecting"
            ? "reconnecting"
            : view.state === "needs_login"
              ? "needs_login"
              : "offline";
      return {
        kind,
        title: cause.title,
        detail: cause.detail,
        retryable: cause.retryless !== true && view.state !== "connecting",
        machine: on,
      };
    }
  }

  if (!machinesListed) {
    return {
      kind: "connecting",
      title: `Connecting to ${on}`,
      detail: `Waiting for ${on}'s machine status.`,
      retryable: false,
      machine: on,
    };
  }

  return {
    kind: "offline",
    title: offlineReason(on),
    detail: `${on} isn't in this machine's list right now. Open Devices to add it again, or choose another machine.`,
    retryable: false,
    machine: on,
  };
}
