import {
  inspectorAddress,
  inspectorOf,
  INSPECTOR_TABS,
  LOCAL_MACHINE,
  readUiDoc,
  withInspector,
  type InspectorState,
  type InspectorTab,
} from "@doriface/protocol/panels";
import type { HcConnection } from "@doriface/client";
import type { Waiting } from "@doriface/ui";
import { useCallback, useMemo } from "react";
import { useActionHandler } from "../keys/dispatcher.ts";
import { useLines } from "../roster/line-wait.ts";
import type { Layout } from "../workspace/use-layout.ts";
import { LAYOUT_LOADING, type MachineLayout } from "../workspace/use-layout-docs.ts";
import { inspectorTabs, type InspectorContext, type InspectorTabSpec } from "./inspector-registry.ts";

/** The inspector column of the space in view: its registered tabs, its state, and how to change it (#3130). */
export interface Inspector {
  readonly tabs: readonly InspectorTabSpec[];
  /** The tab shown: the saved one when it is registered, else the first registered one. */
  readonly tab: InspectorTabSpec;
  readonly context: InspectorContext;
  /** Why the column cannot be changed now (the layout takes no edits), or null. */
  readonly readOnly: string | null;
  /** What the button and the key wait for while the line to its machine is down; it goes before `readOnly`. */
  readonly waiting: Waiting | null;
  /** True while that line is down, having told the person why. */
  readonly refused: () => boolean;
  readonly toggle: () => void;
  /** Closes the column if open (used by medium-tier mutual exclusion and Escape). */
  readonly close: () => void;
  /** Opens the column on a tab, e.g. Files for Open file (#3201). */
  readonly show: (tab: InspectorTab) => void;
}

export const TOGGLE_INSPECTOR = "layout.toggle:inspector";

export interface InspectorDeps {
  readonly layout: Pick<Layout, "active" | "layoutOf" | "openPanel">;
  readonly connection: HcConnection;
  /** The focused pane's folder, null while it is unknown. */
  readonly folder: string | null;
}

/** Null when no tab is registered or no saved space is in view: then there is no column and no toggle. */
export function useInspector({ layout, connection, folder }: InspectorDeps): Inspector | null {
  const active = layout.active;
  const tabs = inspectorTabs(INSPECTOR_TABS);
  const machine = active === null || active.transient ? undefined : layout.layoutOf(active.machine);
  const space = active?.space ?? null;
  const { state, setState, readOnly } = useInspectorDocument(machine, space);
  const first = tabs[0];
  const lines = useLines();
  const on = active?.machine ?? null;
  const waiting = lines.of(on);
  const refused = (): boolean => lines.refused(on);
  const available = first !== undefined && state !== null && (waiting !== null || readOnly === null);
  const toggle = useCallback((): void => {
    if (state !== null) void setState({ open: !state.open });
  }, [setState, state]);
  const close = useCallback((): void => {
    if (state?.open === true) void setState({ open: false });
  }, [setState, state?.open]);
  useActionHandler("app", (action) => {
    if (action !== TOGGLE_INSPECTOR || !available) return false;
    if (!refused()) toggle();
    return true;
  });
  if (active === null || machine === undefined || space === null || state === null || first === undefined) return null;
  const context: InspectorContext = {
    address: inspectorAddress(active.machine ?? LOCAL_MACHINE, space),
    machine: active.machine ?? LOCAL_MACHINE,
    space,
    connection,
    folder,
    state,
    setState,
    openPanel: layout.openPanel,
  };
  const tab = tabs.find((each) => each.id === state.tab) ?? first;
  const show = (id: InspectorTab): void => void setState({ open: true, tab: id });
  return { tabs, tab, context, readOnly, waiting, refused, toggle, close, show };
}

function useInspectorDocument(machine: MachineLayout | undefined, space: string | null) {
  const ui = useMemo(() => machine?.ui ?? readUiDoc(null), [machine?.ui]);
  const state = space === null ? null : inspectorOf(ui, space);
  const editUi = machine?.editUi;
  const setState = useCallback(
    (next: Partial<InspectorState>): Promise<unknown> =>
      editUi === undefined || space === null
        ? Promise.resolve(false)
        : editUi((doc) => withInspector(readUiDoc(doc), space, next)),
    [editUi, space],
  );
  const readOnly = machine?.readOnly ?? (editUi === undefined ? LAYOUT_LOADING : null);
  return { state, setState, readOnly };
}
