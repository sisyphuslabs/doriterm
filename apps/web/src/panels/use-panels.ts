import type { JsonObject } from "@doriface/protocol";
import {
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
  splitEvenly,
} from "@doriface/protocol/layout";
import { localOf, isJsonObject } from "@doriface/protocol";
import {
  paneAddress,
  readUiDoc,
  withEndpoint,
  withHold,
  type BrowserEndpoint,
  type UiDoc,
} from "@doriface/protocol/panels";
import { useCallback } from "react";
import { BROWSER_MOD } from "../browser/browser-kind.ts";
import { tabKey } from "../layout/view.ts";
import { type TelemetryFeature, trackFeatureUsed } from "../telemetry/track.ts";
import { VIEWER_MODS } from "../viewer/viewer-kind.ts";
import { samePanelTarget, type LayoutPane, type LayoutTab } from "../layout/layout-model.ts";
import { TAB_NOT_TOLD_APART } from "../layout/find-tab.ts";
import { newTabWrite, transientSplitWrite, written } from "../layout/pane-writes.ts";
import type { MachineLayout } from "../layout/use-layout-docs.ts";

export interface PanelDeps {
  readonly active: LayoutTab | null;
  readonly tabs: readonly LayoutTab[];
  readonly layoutOf: (machine: string | null) => MachineLayout | undefined;
  readonly show: (key: string, pane: string | null) => void;
  /** The focused pane of the active tab, the one a panel opened `beside` splits. */
  readonly focused: LayoutPane | null;
  /** Says an outcome the person would otherwise have to look for (#5388). */
  readonly told: (message: string) => void;
  /** Notes a panel the person opened (`TypeAhead.wentToPanel`): a panel takes no keyboard, so no focus event notes it. */
  readonly wentToPanel: () => void;
}

/**
 * Where a panel opens: its own tab (the default), or beside the focused pane of the active tab (design, flow 2). Beside,
 * a pane of the same kind in that tab is reused (it shows the new target, or is only selected when it shows it already),
 * so a file from Files and a Cmd/Ctrl-clicked path in a terminal land in one viewer per kind (#3195).
 */
export interface OpenPanelOptions {
  readonly beside?: boolean;
}

/** Panels of this machine's layout (Devices, viewers, browser): panes that show something other than a terminal (#3091). */
export interface Panels {
  /**
   * Shows the panel `mod` with these props: its tab when the document has one for the same target, else a new tab
   * named `name` at the end of this machine's space in view, else at the end of its first space.
   */
  readonly openPanel: (mod: string, name: string, props?: JsonObject, options?: OpenPanelOptions) => Promise<unknown>;
  /** Takes a panel pane (no program runs in it) out of its tab; the tab goes with it when it was the tab's only pane. */
  readonly closePanel: (key: string, pane: string) => Promise<unknown>;
  /** Merges `props` into a panel's `content.props`, keeping every other key of the block as another client wrote it. */
  readonly setPanelProps: (key: string, pane: string, props: JsonObject) => Promise<unknown>;
  /** Writes where this app listens into an agent's grant on a browser pane, while the grant still has `grantKey` (#3207). */
  readonly answerGrant: (key: string, pane: string, grantKey: string, endpoint: BrowserEndpoint) => Promise<unknown>;
  /** Edits a pane's hold in its machine's `doriterm.ui` document; null from `edit` writes nothing. */
  readonly editHold: (
    key: string,
    pane: string,
    edit: (ui: UiDoc, address: string) => JsonObject | null,
  ) => Promise<unknown>;
  /** Removes the agent's hold on a pane: the person took it back. */
  readonly takeBack: (key: string, pane: string) => Promise<unknown>;
}

/** The panes whose opening counts as a feature put to use (`omo.feature`): the browser and the file viewers. */
const PANE_FEATURES = new Map<string, TelemetryFeature>([
  [BROWSER_MOD, "browser_pane"],
  ...Object.values(VIEWER_MODS).map((mod): [string, TelemetryFeature] => [mod, "file_viewer"]),
]);

export function usePanels({ active, tabs, layoutOf, show, focused, told, wentToPanel }: PanelDeps): Panels {
  const openBeside = useCallback(
    (mod: string, props: JsonObject | undefined, reuse: (pane: LayoutPane) => boolean): Promise<unknown> | null => {
      if (active === null || focused === null) return null;
      const layout = layoutOf(active.machine);
      if (layout === undefined || layout.readOnly !== null) return null;
      if (active.transient) {
        const paneId = freshId("p");
        const copy = written(active);
        const split = { axis: "row" as const, block: modBlock(paneId, mod, props), container: freshId("s") };
        const space = { id: freshId("spc"), folder: "" };
        const source = localOf(active.panes[0]?.address ?? "");
        let there: string | null = null;
        const saving = layout.edit((doc, trial) => {
          const write = transientSplitWrite(doc, source, "", copy, split, space);
          if (trial !== true) there = write.instead?.tab ?? null;
          return write.doc;
        });
        return saving.then((placed) => {
          show(tabKey(layout.machineId, there ?? copy.id), paneId);
          return placed;
        });
      }
      const kept = active.panes.find(reuse);
      // Already showing it, as asked (a line to scroll to included): only select it.
      const shown = Object.entries(props ?? {}).every(
        ([key, value]) => JSON.stringify(kept?.props?.[key]) === JSON.stringify(value),
      );
      if (kept !== undefined && samePanelTarget(kept.props, props) && shown) {
        show(active.key, kept.id);
        return Promise.resolve();
      }
      const paneId = kept?.id ?? freshId("p");
      const block = modBlock(paneId, mod, props);
      const saving = layout.edit((doc) =>
        doc === null
          ? null
          : editTab(
              doc,
              active.id,
              (root) => {
                if (kept === undefined) return splitEvenly(root, focused.id, "row", block, freshId("s"));
                const path = pathTo(root, kept.id);
                return path === null ? null : replaceAt(root, path, () => block);
              },
              active.spot,
            ),
      );
      show(active.key, paneId);
      return saving;
    },
    [active, focused, layoutOf, show],
  );

  const openPanel = useCallback(
    (mod: string, name: string, props?: JsonObject, options?: OpenPanelOptions): Promise<unknown> => {
      const feature = PANE_FEATURES.get(mod);
      if (feature !== undefined) trackFeatureUsed(feature);
      if (options?.beside === true) {
        const opened = openBeside(mod, props, (each) => each.mod === mod);
        if (opened !== null) {
          wentToPanel();
          return opened;
        }
      }
      const same = (each: LayoutPane): boolean => each.mod === mod && samePanelTarget(each.props, props);
      const found = tabs.find((tab) => tab.machine === null && tab.panes.some(same));
      const pane = found?.panes.find(same);
      if (found !== undefined && pane !== undefined) {
        wentToPanel();
        show(found.key, pane.id);
        return Promise.resolve();
      }
      const layout = layoutOf(null);
      if (layout === undefined || layout.readOnly !== null) return Promise.resolve(false);
      wentToPanel();
      const id = freshId("tb");
      const paneId = freshId("p");
      const tab: JsonObject = {
        id,
        name,
        root: { children: [modBlock(paneId, mod, props)], id: freshId("s"), type: "row" },
      };
      const here = active !== null && active.machine === null ? active : null;
      const near = here?.transient === false ? here : null;
      // A terminal shown before any tab of the document holds it is saved with the panel, in one space: written alone, the
      // panel would start a space of its own, and the terminal's own write another.
      const kept =
        here?.transient === true
          ? { terminal: localOf(here.panes[0]?.address ?? ""), tab: written(here), follows: true }
          : null;
      const made = freshId("spc");
      const saving = layout.edit((doc) => {
        const first = doc === null ? undefined : docSpaces(doc)[0];
        const space = { id: near?.space ?? first?.id ?? made, folder: first?.folder ?? "" };
        return newTabWrite(doc, "", tab, space, kept).doc;
      });
      show(tabKey(layout.machineId, id), paneId);
      return saving;
    },
    [active, layoutOf, openBeside, show, tabs, wentToPanel],
  );

  const editPanelTab = useCallback(
    (key: string, edit: (doc: JsonObject, tab: LayoutTab) => JsonObject | null): Promise<unknown> => {
      const matches = tabs.filter((each) => each.key === key);
      if (matches.length > 1) {
        told(TAB_NOT_TOLD_APART);
        return Promise.resolve(false);
      }
      const tab = matches[0];
      const layout = tab === undefined ? undefined : layoutOf(tab.machine);
      if (tab === undefined || layout === undefined || layout.readOnly !== null) return Promise.resolve(false);
      return layout.edit((doc) => (doc === null ? null : edit(doc, tab)));
    },
    [layoutOf, tabs, told],
  );

  const closePanel = useCallback(
    (key: string, pane: string): Promise<unknown> =>
      editPanelTab(key, (doc, tab) =>
        tab.panes.length === 1
          ? removeTab(doc, tab.id, tab.spot)
          : editTab(doc, tab.id, (root) => removePane(root, pane), tab.spot),
      ),
    [editPanelTab],
  );

  const setPanelProps = useCallback(
    (key: string, pane: string, props: JsonObject): Promise<unknown> =>
      editPanelTab(key, (doc, tab) =>
        editTab(
          doc,
          tab.id,
          (root) => {
            const path = pathTo(root, pane);
            const block = path === null ? null : nodeAt(root, path);
            if (path === null || block === null || isContainer(block)) return null;
            const content = isJsonObject(block["content"]) ? block["content"] : {};
            const before = isJsonObject(content["props"]) ? content["props"] : {};
            if (Object.entries(props).every(([name, value]) => before[name] === value)) return null;
            return replaceAt(root, path, () => ({ ...block, content: { ...content, props: { ...before, ...props } } }));
          },
          tab.spot,
        ),
      ),
    [editPanelTab],
  );

  const editHold = useCallback(
    (key: string, pane: string, edit: (ui: UiDoc, address: string) => JsonObject | null): Promise<unknown> => {
      const tab = tabs.find((each) => each.key === key);
      const editUi = tab === undefined ? undefined : layoutOf(tab.machine)?.editUi;
      if (tab === undefined || editUi === undefined) return Promise.resolve(false);
      return editUi((doc) => edit(readUiDoc(doc), paneAddress("local", tab.id, pane)));
    },
    [layoutOf, tabs],
  );
  const answerGrant = useCallback(
    (key: string, pane: string, grantKey: string, endpoint: BrowserEndpoint): Promise<unknown> =>
      editHold(key, pane, (ui, address) => withEndpoint(ui, address, grantKey, endpoint)),
    [editHold],
  );
  const takeBack = useCallback(
    (key: string, pane: string): Promise<unknown> => editHold(key, pane, (ui, address) => withHold(ui, address, null)),
    [editHold],
  );

  return { openPanel, closePanel, setPanelProps, answerGrant, editHold, takeBack };
}
