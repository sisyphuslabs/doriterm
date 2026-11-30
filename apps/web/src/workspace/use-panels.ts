import type { JsonObject } from "@doriface/protocol";
import {
  addTab,
  docSpaces,
  editTab,
  freshId,
  isContainer,
  modBlock,
  nodeAt,
  pathTo,
  removePane,
  removeTab,
  replaceAt,
} from "@doriface/protocol/layout";
import { isJsonObject } from "@doriface/protocol";
import { useCallback } from "react";
import { tabKey } from "../layout/view.ts";
import { samePanelTarget, type LayoutPane, type LayoutTab } from "./layout-model.ts";
import type { MachineLayout } from "./use-layout-docs.ts";

export interface PanelDeps {
  readonly active: LayoutTab | null;
  readonly tabs: readonly LayoutTab[];
  readonly layoutOf: (machine: string | null) => MachineLayout | undefined;
  readonly show: (key: string, pane: string | null, select?: boolean) => void;
}

/** Panels of this machine's layout (Devices, viewers, browser): panes that show something other than a terminal (#3091). */
export interface Panels {
  /**
   * Shows the panel `mod` with these props: its tab when the document has one for the same target, else a new tab
   * named `name` after the selected tab of this machine's space in view, else in its first space.
   */
  readonly openPanel: (mod: string, name: string, props?: JsonObject) => Promise<unknown>;
  /** Takes a panel pane (no program runs in it) out of its tab; the tab goes with it when it was the tab's only pane. */
  readonly closePanel: (key: string, pane: string) => Promise<unknown>;
  /** Merges `props` into a panel's `content.props`, keeping every other key of the block as another client wrote it. */
  readonly setPanelProps: (key: string, pane: string, props: JsonObject) => Promise<unknown>;
}

export function usePanels({ active, tabs, layoutOf, show }: PanelDeps): Panels {
  const openPanel = useCallback(
    (mod: string, name: string, props?: JsonObject): Promise<unknown> => {
      const same = (each: LayoutPane): boolean => each.mod === mod && samePanelTarget(each.props, props);
      const found = tabs.find((tab) => tab.machine === null && tab.panes.some(same));
      const pane = found?.panes.find(same);
      if (found !== undefined && pane !== undefined) {
        show(found.key, pane.id);
        return Promise.resolve();
      }
      const layout = layoutOf(null);
      if (layout === undefined || layout.readOnly !== null) return Promise.resolve(false);
      const id = freshId("tb");
      const paneId = freshId("p");
      const tab: JsonObject = {
        id,
        name,
        root: { children: [modBlock(paneId, mod, props)], id: freshId("s"), type: "row" },
      };
      const near = active !== null && !active.transient && active.machine === null ? active : null;
      const first = layout.doc === null ? undefined : docSpaces(layout.doc)[0];
      const space = { id: near?.space ?? first?.id ?? freshId("spc"), folder: first?.folder ?? "" };
      const saving = layout.edit((doc) => addTab(doc, space, tab, near?.id, layout.pins));
      show(tabKey(layout.machineId, id), paneId);
      return saving;
    },
    [active, layoutOf, show, tabs],
  );

  const editPanelTab = useCallback(
    (key: string, edit: (doc: JsonObject, tab: LayoutTab) => JsonObject | null): Promise<unknown> => {
      const tab = tabs.find((each) => each.key === key);
      const layout = tab === undefined ? undefined : layoutOf(tab.machine);
      if (tab === undefined || layout === undefined || layout.readOnly !== null) return Promise.resolve(false);
      return layout.edit((doc) => (doc === null ? null : edit(doc, tab)));
    },
    [layoutOf, tabs],
  );

  const closePanel = useCallback(
    (key: string, pane: string): Promise<unknown> =>
      editPanelTab(key, (doc, tab) =>
        tab.panes.length === 1 ? removeTab(doc, tab.id) : editTab(doc, tab.id, (root) => removePane(root, pane)),
      ),
    [editPanelTab],
  );

  const setPanelProps = useCallback(
    (key: string, pane: string, props: JsonObject): Promise<unknown> =>
      editPanelTab(key, (doc, tab) =>
        editTab(doc, tab.id, (root) => {
          const path = pathTo(root, pane);
          const block = path === null ? null : nodeAt(root, path);
          if (path === null || block === null || isContainer(block)) return null;
          const content = isJsonObject(block["content"]) ? block["content"] : {};
          const before = isJsonObject(content["props"]) ? content["props"] : {};
          if (Object.entries(props).every(([name, value]) => before[name] === value)) return null;
          return replaceAt(root, path, () => ({ ...block, content: { ...content, props: { ...before, ...props } } }));
        }),
      ),
    [editPanelTab],
  );

  return { openPanel, closePanel, setPanelProps };
}
