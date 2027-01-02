import { machineOf, localOf, type JsonObject, type Terminal } from "@doriface/protocol";
import { addTab, freshId, panesOf, remoteTerminalOf, tabEntries, terminalBlock } from "@doriface/protocol/layout";
import { spaceKey, tabKey } from "./view.ts";
import { looseTerminals } from "./adoption.ts";
import { offlineReason } from "../roster/machine-state.ts";
import { placeOf } from "./placement.ts";
import type { MachineIds } from "../roster/tab-keys.ts";
import type { MachineLayout } from "./use-layout-docs.ts";
import { type LayoutTab, TRANSIENT } from "./layout-model.ts";
import { layoutIds, looseKey } from "./terminal-ids.ts";
import { type Named, shownBy } from "./borrowed.ts";

function docTabs(layout: MachineLayout, layouts: readonly Named[]): LayoutTab[] {
  if (layout.doc === null) return [];
  return tabEntries(layout.doc, layout.pins).map(({ tab, spot }) => ({
    key: tabKey(layout.machineId, tab.id),
    id: tab.id,
    space: tab.space,
    spaceKey: spaceKey(layout.machineId, tab.space),
    machine: layout.machine,
    name: tab.name,
    root: tab.root,
    pinned: tab.pinned,
    spot,
    panes: panesOf(tab.root).map((pane) => {
      // A borrowed pane this reader resolves is a terminal; one it cannot stays the panel its block is.
      const address = shownBy(pane, layout.machine, layouts);
      const remote = address !== null && remoteTerminalOf(pane) !== null;
      return {
        id: pane.id,
        address,
        mod: remote ? null : pane.mod,
        props: remote ? null : pane.props,
      };
    }),
    readOnly: layout.readOnly,
    transient: false,
  }));
}

function looseTab(address: string, layouts: readonly MachineLayout[], ids: MachineIds): LayoutTab {
  const machine = machineOf(address) ?? null;
  const owner = layouts.find((layout) => layout.machine === machine);
  return {
    key: looseKey(address, ids),
    id: looseKey(address, ids),
    space: "",
    spaceKey: looseKey(address, ids),
    machine,
    name: "",
    root: { children: [terminalBlock(TRANSIENT, localOf(address))], id: "", type: "row" },
    pinned: false,
    panes: [{ id: TRANSIENT, address, mod: null, props: null }],
    // A machine with no layout here is offline; one whose layout takes edits (null) is not (#2721).
    readOnly: owner === undefined ? offlineReason() : owner.readOnly,
    transient: true,
  };
}

/**
 * Every tab of every machine's document, this core's first, then the terminals opened on this screen while their
 * machine's layout could not take a tab (`loose`: offline, loading). With no tab at all, the first live terminal is
 * shown alone, as it opened before the layout lived in the core, but only while this core has no layout yet: a layout
 * whose tabs were all closed shows none while a terminal runs on outside any tab (started outside the app, or kept by an
 * older build's Keep running), so the workspace is empty and the terminal waits in the sidebar (#354).
 */
export function buildTabs(
  layouts: readonly MachineLayout[],
  terminals: readonly Terminal[],
  loose: readonly string[] = [],
): LayoutTab[] {
  const tabs = layouts.flatMap((layout) => docTabs(layout, layouts));
  const shown = new Set(tabs.flatMap((tab) => tab.panes.map((pane) => pane.address)));
  const ids = layoutIds(layouts);
  const extra = loose.filter((address) => !shown.has(address)).map((address) => looseTab(address, layouts, ids));
  if (tabs.length + extra.length > 0) return [...tabs, ...extra];
  const local = layouts.find((layout) => layout.machine === null);
  const first = terminals.find((terminal) => terminal.state === "live");
  if (local === undefined || !local.loaded || local.doc !== null || first === undefined) return [];
  return [
    {
      ...looseTab(first.address, layouts, ids),
      key: TRANSIENT,
      id: TRANSIENT,
      spaceKey: TRANSIENT,
    },
  ];
}

/**
 * The tabs the tab bar shows: those of the space selected (the space of the tab in view, or an empty space the person
 * picked), in their document's order, as herdr-app's strip shows the selected space's tabs (#404, #5378).
 */
export function spaceTabs(tabs: readonly LayoutTab[], space: string | null): LayoutTab[] {
  return space === null ? [] : tabs.filter((tab) => tab.spaceKey === space);
}

/**
 * The document with every terminal of its machine that is loose (`looseTerminals`: live, no tab shows it, and it gets a
 * tab of its own) adopted as one (#404), each in the space `placeOf` names. Tabs are added in the order the terminals
 * started (#1269).
 * Null when every terminal has a tab, so nothing is written; read inside the document's edit, so a reload or a second
 * device adopts nothing twice.
 */
export function adoptLoose(
  doc: JsonObject | null,
  terminals: readonly Terminal[],
  makeId: (prefix: "tb" | "p" | "spc") => string = freshId,
): JsonObject | null {
  const loose = looseTerminals(doc, terminals);
  if (loose.length === 0) return null;
  let next = doc;
  for (const terminal of loose) {
    const id = makeId("tb");
    const tab: JsonObject = {
      id,
      name: "",
      root: { children: [terminalBlock(makeId("p"), localOf(terminal.address))], id, type: "row" },
    };
    next = addTab(next, placeOf(next, terminal, makeId), tab);
  }
  return next;
}
