// `dt.devices`: the Devices hub as a pane of the machine's window (dt.panes with kind devices),
// through the same journaled write as every workspace call, so dt.workspace.undo() takes it back.
// The app draws it on every device.
import { commit, type Change, type Deps } from "./commit.ts";
import { checkOptions } from "./dialect/refusals.ts";
import { fail } from "./errors.ts";
import { DEVICES_MOD } from "./pane-kinds.ts";
import { panesIn } from "./pane-rows.ts";
import { planClose } from "./pane-plan.ts";
import { openPane } from "./panes-api.ts";
import { LOCAL } from "./rpc.ts";
import { paneOf } from "./viewer-model.ts";

export { DEVICES_MOD };

export type DevicesAt = { readonly on?: string; readonly dryRun?: boolean };
const AT = ["on", "dryRun"];

export const devicesApi = (deps: Deps) => ({
  /** The Devices tab once: kept where it is when the window has one, else added to the first space (Home when none). */
  show: async (at: DevicesAt = {}): Promise<Change> => {
    checkOptions(fail, "devices.show", at, AT);
    const { pane: _pane, ...change } = await openPane(deps, {
      machine: at.on ?? LOCAL,
      spec: { kind: "devices" },
      place: {},
      label: "show Devices",
      dryRun: at.dryRun,
    });
    return change;
  },
  /** Closes the window's Devices pane; nothing to do when none is open. */
  close: async (at: DevicesAt = {}): Promise<Change> => {
    checkOptions(fail, "devices.close", at, AT);
    const machine = at.on ?? LOCAL;
    return commit(deps, {
      machine,
      label: "close Devices",
      plan: (snap) => {
        const shown = panesIn(machine, snap.spaces).find((row) => row.kind === "devices");
        if (shown === undefined) return { ops: [], notes: ["Devices is not open"] };
        return planClose(paneOf(shown.pane).pane, undefined)(snap);
      },
      dryRun: at.dryRun === true,
    });
  },
});
