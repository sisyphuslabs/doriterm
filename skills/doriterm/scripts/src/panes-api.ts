// `dt.panes`: the one surface for a pane of any kind (terminal, file, image, PDF, diff, browser,
// Devices, Sessions). Each write is a journaled window change like every dt.workspace call, so
// dt.workspace.undo() takes it back, and each takes dryRun.
import { commit, type Change, type Deps } from "./commit.ts";
import { checkOptions } from "./dialect/refusals.ts";
import { readDoc, viewOf } from "./doc.ts";
import { fail } from "./errors.ts";
import { PLACE, windowOf, type PanelPlace } from "./panel-open.ts";
import { specOf, tabNameOf, type PaneSpec, type PaneTarget } from "./pane-kinds.ts";
import { panesIn, type PaneRow } from "./pane-rows.ts";
import { planClose, planOpen, type WhenShown } from "./pane-plan.ts";
import type { FocusRequest } from "./panels.ts";
import type { Side } from "./panes.ts";
import { LOCAL } from "./rpc.ts";
import { wordsOf } from "./targets.ts";
import { paneOf } from "./viewer-model.ts";

export type PaneOpen = PaneTarget &
  PanelPlace & {
    /** Whose window (default: local). */
    readonly on?: string;
    readonly dryRun?: boolean;
  };
export type PaneSplit = Omit<PaneTarget, "kind"> & {
  /** Default: terminal. */
  readonly kind?: PaneTarget["kind"];
  readonly side?: Side;
  readonly on?: string;
  readonly asked?: string;
  readonly dryRun?: boolean;
};
export type PaneClose = {
  readonly on?: string;
  readonly asked?: string;
  readonly dryRun?: boolean;
};
export type PaneOpened = Change & { readonly pane: string };

const TARGET = ["kind", "terminal", "path", "from", "folder", "mode", "url"];

/** Opens `spec` in `machine`'s window; the per-kind calls pass the label their journal keeps. */
export const openPane = async (
  deps: Deps,
  request: {
    readonly machine: string;
    readonly spec: PaneSpec;
    readonly place: PanelPlace;
    readonly label: string;
    readonly dryRun?: boolean | undefined;
    readonly whenShown?: WhenShown;
  },
): Promise<PaneOpened> => {
  const out = { pane: "" };
  const asked = wordsOf(request.place.asked);
  const change = await commit(deps, {
    machine: request.machine,
    label: request.label,
    plan: planOpen(request.machine, request.spec, request.place, out, request.whenShown),
    dryRun: request.dryRun === true,
    ...(asked === undefined ? {} : { asked }),
  });
  return { ...change, pane: out.pane };
};

const placeOf = ({ beside, side, space, asked }: PanelPlace): PanelPlace => ({
  ...(beside === undefined ? {} : { beside }),
  ...(side === undefined ? {} : { side }),
  ...(space === undefined ? {} : { space }),
  ...(asked === undefined ? {} : { asked }),
});

export const panesApi = (deps: Deps, focus: (pane: string) => Promise<FocusRequest>) => {
  const open = async (given: PaneOpen): Promise<PaneOpened> => {
    checkOptions(fail, "panes.open", given, [...TARGET, ...PLACE, "on", "dryRun"]);
    const machine = windowOf(given);
    const spec = specOf(given, machine);
    return openPane(deps, {
      machine,
      spec,
      place: placeOf(given),
      label: `open ${spec.kind} ${tabNameOf(spec)}`,
      dryRun: given.dryRun,
    });
  };
  return {
    /** Shows a target in a pane, beside a pane or in a tab of its own; a pane showing it is kept. */
    open,
    /** Splits `pane` (an address, its id or the terminal it shows) and shows a target of any kind. */
    split: async (pane: string, given: PaneSplit = {}): Promise<PaneOpened> => {
      checkOptions(fail, "panes.split", given, [...TARGET, "side", "on", "asked", "dryRun"]);
      const at = paneOf(pane, given.on ?? LOCAL);
      return open({ ...given, kind: given.kind ?? "terminal", on: at.machine, beside: at.pane });
    },
    /** Takes a pane of any kind out of its tab; a terminal keeps running, a tab left empty goes. */
    close: async (pane: string, given: PaneClose = {}): Promise<Change> => {
      checkOptions(fail, "panes.close", given, ["on", "asked", "dryRun"]);
      const at = paneOf(pane, given.on ?? LOCAL);
      const asked = wordsOf(given.asked);
      return commit(deps, {
        machine: at.machine,
        label: `close pane ${at.pane}`,
        plan: planClose(at.pane, asked),
        dryRun: given.dryRun === true,
        ...(asked === undefined ? {} : { asked }),
      });
    },
    /** Every device showing the window moves to `pane` (`<machine>/<tab>/<pane>`). */
    focus,
    /** Every pane of a window, of every kind, with its address, kind and target. */
    list: async (at: { readonly on?: string } = {}): Promise<readonly PaneRow[]> => {
      checkOptions(fail, "panes.list", at, ["on"]);
      const machine = at.on ?? LOCAL;
      return panesIn(machine, viewOf((await readDoc(deps.rpc, machine)).value));
    },
  };
};

export type PanesApi = ReturnType<typeof panesApi>;
