import { useCallback } from "react";
import { renameTab as renameDocTab, pinEdit, placePinned } from "@doriface/protocol/layout";
import { spaceTabs } from "../layout/build-tabs.ts";
import { findTabByKeyOrInstance, tabInstance } from "../layout/find-tab.ts";
import type { LayoutTab } from "../layout/layout-model.ts";
import type { MachineLayout } from "../layout/use-layout-docs.ts";
import type { Layout } from "./tab-layout.ts";

/** Edits to a tab where it stands: its name, its pin, and which others a close takes along. */
export function useTabEdits(
  tabs: readonly LayoutTab[],
  byMachine: ReadonlyMap<string | null, MachineLayout>,
): Pick<Layout, "renameTab" | "pinTab" | "closeSetOf"> {
  const renameTab = useCallback(
    async (key: string, name: string): Promise<void> => {
      const tab = tabs.find((each) => each.key === key);
      const layout = tab === undefined ? undefined : byMachine.get(tab.machine);
      if (tab === undefined || tab.transient || layout === undefined) throw new Error("This tab is not saved yet.");
      if (layout.readOnly !== null) throw new Error(layout.readOnly);
      await layout.edit((doc) => (doc === null ? null : renameDocTab(doc, tab.id, name, tab.spot)));
    },
    [byMachine, tabs],
  );
  const pinTab = useCallback(
    async (key: string, pinned: boolean): Promise<void> => {
      const tab = tabs.find((each) => each.key === key);
      const layout = tab === undefined ? undefined : byMachine.get(tab.machine);
      if (tab === undefined || tab.transient || layout === undefined) throw new Error("This tab is not saved yet.");
      if (layout.readOnly !== null) throw new Error(layout.readOnly);
      if (layout.editPins === undefined) throw new Error("The pins of this machine cannot take changes now.");
      const pins = layout.pins ?? new Set<string>();
      const live = tabs.filter((each) => each.machine === tab.machine && !each.transient).map((each) => each.id);
      await Promise.all([
        layout.editPins(pinEdit(live, tab.id, pinned)),
        layout.edit((doc) => (doc === null ? null : placePinned(doc, tab.id, pins))),
      ]);
    },
    [byMachine, tabs],
  );
  const closeSetOf = useCallback(
    (key: string, which: "right" | "others"): readonly string[] => {
      const tab = findTabByKeyOrInstance(tabs, key);
      if (tab === undefined || tab.transient) return [];
      const strip = spaceTabs(tabs, tab.spaceKey);
      const at = strip.indexOf(tab);
      if (at === -1) return [];
      const after = which === "right" ? strip.slice(at + 1) : strip.filter((_, index) => index !== at);
      return after.filter((each) => !each.pinned).map(tabInstance);
    },
    [tabs],
  );
  return { renameTab, pinTab, closeSetOf };
}
