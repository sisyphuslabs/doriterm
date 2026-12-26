import type { JsonObject, Terminal } from "@doriface/protocol";
import {
  addTab,
  type EntrySpot,
  freshId,
  type Node,
  type PaneRef,
  panesOf,
  remoteTerminalBlock,
  remoteTerminalOf,
  tabEntries,
  tabsOf,
  terminalBlock,
} from "@doriface/protocol/layout";
import { spaceKey, tabKey, type View } from "../layout/view.ts";
import { looseTerminals } from "./adoption.ts";
import { offlineReason } from "../roster/machine-state.ts";
import { machineOf } from "./model.ts";
import { placeOf } from "./placement.ts";
import { type MachineIds, tabKey as terminalKey } from "../layout/tab-keys.ts";
import type { MachineLayout } from "./use-layout-docs.ts";

export interface LayoutPane {
  readonly id: string;
  /** The terminal's address as this core names it (`build-box/t3`), or null for a herdr-app panel. */
  readonly address: string | null;
  readonly mod: string | null;
  /** The panel's own state (`content.props`); null for a terminal. */
  readonly props: JsonObject | null;
  /** The id its view is mounted under, when that is not `id` (see `keepMounts`). */
  readonly mount?: string;
}

export interface LayoutTab {
  readonly key: string;
  readonly id: string;
  readonly space: string;
  /** The space it belongs to across machines (`spaceKey`); a tab of no document is a space of its own. */
  readonly spaceKey: string;
  readonly machine: string | null;
  readonly name: string;
  readonly root: Node;
  /** Pinned in front of its space's other tabs (#1561). */
  readonly pinned: boolean;
  readonly panes: readonly LayoutPane[];
  readonly readOnly: string | null;
  /** Not in any document (the first live terminal shown alone, or a loose tab); written once it is split. */
  readonly transient: boolean;
  /** The key its panel is mounted under, when that is not `key` (see `keepMounts`). */
  readonly mount?: string;
  /** Its place among the tabs sharing its id in the layout document (#5388). */
  readonly spot?: EntrySpot;
}

/** Where a view is mounted: its tab's panel key and its pane's key. */
export interface Mount {
  readonly tab: string;
  readonly pane: string;
}

/** What keepMounts remembers from one render to the next. */
export interface Mounts {
  /**
   * Terminals shown in a tab of no document (transient or loose), by what each is remembered by (tab-keys.ts): where
   * their views are mounted. Not by address: a machine renamed in the render that first shows the document tab must not
   * hide the view it takes over (#1775).
   */
  readonly shown: Map<string, Mount>;
  /**
   * Per document tab, decided when it first shows and kept for good (a tab's id is never reused): the view it took over
   * (its pane id and that mount), or none. A tab that drops out of a render and comes back keeps its decision.
   */
  readonly taken: Map<string, { readonly pane: string; readonly mount: Mount } | null>;
  /** Per terminal (by its tab-keys.ts key, as `shown`), where the document tab that showed it last was mounted, for a loose tab that outlives it. */
  readonly docs: Map<string, Mount>;
}

export const newMounts = (): Mounts => ({ shown: new Map(), taken: new Map(), docs: new Map() });

/** Where a document tab's pane is mounted after `keepMounts` decided its take-over. */
const mountOf = (tab: LayoutTab, pane: LayoutPane): Mount => ({
  tab: tab.mount ?? tab.key,
  pane: pane.mount ?? pane.id,
});

/** No machine listed: what tab-keys.ts remembers a terminal by before machine.list names its machine. */
const UNLISTED: MachineIds = { byName: new Map(), byId: new Map() };

/**
 * A document tab that takes over a terminal this screen showed in a tab of no document (the first live terminal shown
 * alone while its tab was still being written, or a loose tab) keeps that tab's panel and pane keys, so the terminal's
 * view is not mounted again: a remount drops the keys typed into it meanwhile (#381). Decided when the document tab
 * first shows and kept while it lives; nothing else changes, since tabs and panes are still named by `key` and `id`.
 *
 * The other way round too: a loose tab whose terminal a document tab showed until that tab went (a write that was not
 * saved, replaced by the document as the core holds it) keeps that tab's keys, so the view the person had open stays
 * mounted and selected (`pick` finds it by `mount`) instead of being drawn again as a new tab.
 */
export function keepMounts(tabs: readonly LayoutTab[], mounts: Mounts, ids: MachineIds): LayoutTab[] {
  const inUse = new Set(tabs.flatMap((tab) => (tab.transient ? [tab.key] : [])));
  for (const taken of mounts.taken.values()) if (taken !== null) inUse.add(taken.mount.tab);
  const present = new Set(tabs.map((tab) => tab.key));
  // A view recorded while its machine was not yet listed is remembered by the `name:` key; once the machine is listed
  // the same terminal's key is `id:`, so that render looks under both (#2107).
  const recordedAs = (address: string): string | undefined =>
    [terminalKey(address, ids), terminalKey(address, UNLISTED)].find((key) => mounts.shown.has(key));
  const kept = tabs.map((tab): LayoutTab => {
    if (tab.transient) {
      const pane = tab.panes[0];
      if (pane?.address == null) return tab;
      const shownAs = terminalKey(pane.address, ids);
      const went = mounts.docs.get(shownAs);
      const inherited = went !== undefined && !present.has(went.tab) ? went : undefined;
      mounts.shown.set(shownAs, inherited ?? { tab: tab.key, pane: pane.id });
      // Once its machine is listed, the `name:` record from before is stale: no later tab may take it (#2141).
      const unlisted = terminalKey(pane.address, UNLISTED);
      if (unlisted !== shownAs) mounts.shown.delete(unlisted);
      if (inherited === undefined) return tab;
      return { ...tab, mount: inherited.tab, panes: [{ ...pane, mount: inherited.pane }] };
    }
    if (!mounts.taken.has(tab.key)) {
      const pane = tab.panes.find((each) => each.address !== null && recordedAs(each.address) !== undefined);
      const shownAs = pane?.address == null ? undefined : recordedAs(pane.address);
      const mount = shownAs === undefined ? undefined : mounts.shown.get(shownAs);
      const free = mount !== undefined && !inUse.has(mount.tab);
      mounts.taken.set(tab.key, pane !== undefined && mount !== undefined && free ? { pane: pane.id, mount } : null);
      if (shownAs !== undefined && free) {
        mounts.shown.delete(shownAs);
        inUse.add(mount.tab);
      }
    }
    const taken = mounts.taken.get(tab.key);
    if (taken === null || taken === undefined) return tab;
    const panes = tab.panes.map((pane) => (pane.id === taken.pane ? { ...pane, mount: taken.mount.pane } : pane));
    return { ...tab, mount: taken.mount.tab, panes };
  });
  for (const tab of kept) {
    if (tab.transient) continue;
    for (const pane of tab.panes)
      if (pane.address !== null) mounts.docs.set(terminalKey(pane.address, ids), mountOf(tab, pane));
  }
  return kept;
}

export const TRANSIENT = "transient";

/** Whether two panels show the same thing: the same file or folder on the same machine, the same page, or the panel itself. */
export const samePanelTarget = (a: JsonObject | null, b: JsonObject | undefined): boolean =>
  ["path", "folder", "on", "url", "via", "core"].every((key) => (a?.[key] ?? null) === (b?.[key] ?? null));
const LOOSE = "loose:";
/** hc's permanent machine ids by the names the layouts give the machines now, both ways. */
export function layoutIds(layouts: readonly MachineLayout[]): MachineIds {
  const named = layouts.flatMap((layout) =>
    layout.machine === null || layout.machineId === null ? [] : [[layout.machine, layout.machineId] as const],
  );
  return { byName: new Map(named), byId: new Map(named.map(([name, id]) => [id, name])) };
}

/** A loose tab's key, from what its terminal is remembered by (tab-keys.ts): a machine rename keeps it (#459). */
export const looseKey = (address: string, ids: MachineIds): string => `${LOOSE}${terminalKey(address, ids)}`;

export const qualify = (local: string, machine: string | null): string =>
  machine === null ? local : `${machine}/${local}`;

export function localOf(address: string): string {
  const slash = address.indexOf("/");
  return slash === -1 ? address : address.slice(slash + 1);
}

/** What tells machines apart for a borrowed pane: what this reader calls each, and the permanent id of its core. */
type Named = Pick<MachineLayout, "machine" | "coreId">;

/**
 * The terminal a document's pane shows, as this core names it: one of the document's own machine, or one it borrows from
 * another (`remoteTerminalOf`, dragged into a split there); null for a panel.
 *
 * A borrowed pane names its machine by its core's permanent id, and each reader resolves that for itself (`layouts`:
 * every machine this reader knows): its own id is its own terminal, an added machine's is `name/terminal`. A machine
 * this reader has not added resolves to no terminal, so the block stays a panel: `t3` there is never read as `t3` here.
 */
function shownBy(pane: PaneRef, machine: string | null, layouts: readonly Named[]): string | null {
  const remote = remoteTerminalOf(pane);
  if (remote === null) return pane.terminal === null ? null : qualify(pane.terminal, machine);
  const home = layouts.find((layout) => layout.coreId === remote.machine);
  return home === undefined ? null : qualify(remote.terminal, home.machine);
}

/** Whether a pane shows a terminal of another machine than the one whose document holds its tab. */
export const borrowed = (tab: Pick<LayoutTab, "machine">, pane: Pick<LayoutPane, "address">): boolean =>
  pane.address !== null && (machineOf(pane.address) ?? null) !== tab.machine;

/**
 * What a document of `machine` names the machine of `address` by when the terminal is not its own: the permanent id of
 * that machine's core (`layoutOf`: its layout, by what this core calls it), the same for every reader. Undefined for a
 * terminal of the document's own machine; null when its core's id is not known, so no block can name it and it cannot
 * be shown there.
 */
export function awayCore(
  address: string,
  machine: string | null,
  layoutOf: (machine: string | null) => Pick<MachineLayout, "coreId"> | undefined,
): string | null | undefined {
  const home = machineOf(address) ?? null;
  if (home === machine) return undefined;
  const core = layoutOf(home)?.coreId;
  return core === undefined || core === "" ? null : core;
}

/**
 * The terminals closing a tab ends: those its own machine runs. One it borrows from another machine goes back to that
 * machine's layout still running, since the tab only showed it.
 */
export const endedWith = (tab: Pick<LayoutTab, "machine" | "panes">): string[] =>
  tab.panes.flatMap((pane) => (pane.address === null || borrowed(tab, pane) ? [] : [pane.address]));

/**
 * The block that shows `address` in a document of `machine`: its own terminal by its local address, else a borrowed one
 * naming its machine's core (`awayCore`). Null when that core's id is not known: nothing is written for it.
 */
export function blockFor(
  id: string,
  address: string,
  machine: string | null,
  layoutOf: (machine: string | null) => Pick<MachineLayout, "coreId"> | undefined,
): Node | null {
  const core = awayCore(address, machine, layoutOf);
  if (core === null) return null;
  return core === undefined
    ? terminalBlock(id, localOf(address))
    : remoteTerminalBlock(id, { machine: core, terminal: localOf(address) });
}

/**
 * Every terminal a document shows by a block naming its machine, as this core names it: its home adopts none of them.
 * One whose machine this reader has not added is no terminal of its own, so it is not among them.
 */
export function borrowedAddresses(layouts: readonly Pick<MachineLayout, "doc" | "machine" | "coreId">[]): Set<string> {
  const found = new Set<string>();
  for (const layout of layouts) {
    for (const tab of layout.doc === null ? [] : tabsOf(layout.doc)) {
      for (const pane of panesOf(tab.root)) {
        const address = remoteTerminalOf(pane) === null ? null : shownBy(pane, layout.machine, layouts);
        if (address !== null) found.add(address);
      }
    }
  }
  return found;
}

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

export interface Picked {
  readonly active: LayoutTab | null;
  readonly focused: LayoutPane | null;
  readonly zoomed: string | null;
}

/**
 * The selected tab and its focused pane: what the view remembers when it is still there, else the document tab that took
 * over its view (a loose or lone tab whose terminal a document now holds, as an adoption writes it: keepMounts), else
 * the first. Without the take-over a loose tab adopted into its machine's layout would lose the selection to the first
 * tab while its terminal's view lived on, hidden (#495). With `space` (an empty space the person picked, #5378) only
 * that space's tabs are chosen, and none is selected when it has no tab.
 */
export function pick(
  tabs: readonly LayoutTab[],
  view: View & { readonly space?: string | null },
  fresh: string | null = null,
): Picked {
  const space = view.space ?? null;
  const inSpace = (tab: LayoutTab): boolean => space === null || tab.spaceKey === space;
  const selected = tabs.find((tab) => tab.key === view.active && inSpace(tab));
  // A transient split may land in the tab that adopted its source. Its fresh pane is already on screen while the
  // write is pending; viewInstead records the saved tab key on acknowledgement. Pane keys must work in between.
  const split =
    selected === undefined && fresh !== null && view.active !== null && view.focused[view.active] === fresh
      ? tabs.find((tab) => tab.panes.some((pane) => pane.id === fresh) && inSpace(tab))
      : undefined;
  const active =
    selected ??
    split ??
    tabs.find((tab) => tab.mount === view.active && inSpace(tab)) ??
    (space === null ? tabs[0] : (tabs.find((tab) => tab.key === view.spaces[space]) ?? tabs.find(inSpace))) ??
    null;
  if (active === null) return { active, focused: null, zoomed: null };
  const remembered = split === undefined ? view.focused[active.key] : fresh;
  const focused = active.panes.find((pane) => pane.id === remembered) ?? active.panes[0] ?? null;
  const zoomed = view.zoomed[active.key];
  return {
    active,
    focused,
    zoomed: active.panes.some((pane) => pane.id === zoomed) ? (zoomed ?? null) : null,
  };
}

/**
 * What `view.active` holds while `tab` is in view. A tab of no document that inherited the view of a refused write
 * (keepMounts) is held by that mount: the document tab that saves it inherits the same mount, not its key, so `pick`
 * finds it before and after that save.
 */
export const selectionOf = (tab: LayoutTab): string => (tab.transient ? (tab.mount ?? tab.key) : tab.key);

/** The pane `pick` focuses once the tab `key` is the one in view; null when no tab is `key`. */
export function landingPane(tabs: readonly LayoutTab[], focused: View["focused"], key: string): string | null {
  const tab = tabs.find((each) => each.key === key) ?? tabs.find((each) => each.mount === key);
  if (tab === undefined) return null;
  return (tab.panes.find((pane) => pane.id === focused[tab.key]) ?? tab.panes[0])?.id ?? null;
}

/**
 * What a new tab for `address` does with the tab in view when no document holds that tab (`transient`). One of the new
 * tab's machine goes beside it in the same write (`with-new`) when that layout takes edits. The first live terminal
 * shown alone goes to its own machine's layout (`apart`) otherwise, as buildTabs stops showing it once any document
 * holds a tab; a loose tab stays as it is.
 */
export function keepTransient(
  active: LayoutTab | null,
  address: string,
  writable: boolean,
): "with-new" | "apart" | null {
  if (active === null || !active.transient || active.panes[0]?.address === address) return null;
  if (writable && active.machine === (machineOf(address) ?? null)) return "with-new";
  return active.key === TRANSIENT ? "apart" : null;
}

/**
 * The tab shown once this screen closes `closed`, the tab in view, as herdr-app's `remove_tab` picks it: the tab that
 * slides into its place in its space, else that space's last. A space left with no tab goes (`remove_space`): the space
 * that slides into its place, else the last one, is shown on the tab it showed last (`remembered`), else its first.
 * `closed` is the closing tab's `tabInstance`, so another tab with the same id stays one it can pick (#5388).
 * Returned as `view.active` holds it (selectionOf); null when no other tab is open.
 */
export function afterClosing(
  tabs: readonly LayoutTab[],
  closed: string,
  remembered: Readonly<Record<string, string>> = {},
): string | null {
  const space = tabs.find((tab) => tabInstance(tab) === closed)?.spaceKey;
  const others = tabs.filter((tab) => tabInstance(tab) !== closed);
  const same = tabs.filter((tab) => tab.spaceKey === space);
  const slot = same.findIndex((tab) => tabInstance(tab) === closed);
  const kept = same.filter((tab) => tabInstance(tab) !== closed);
  const inSpace = kept[slot] ?? kept.at(-1);
  if (inSpace !== undefined) return selectionOf(inSpace);
  const order = [...new Set(tabs.map((tab) => tab.spaceKey))];
  const left = order.filter((key) => key !== space);
  const next = order.slice(order.indexOf(space ?? "") + 1).find((key) => key !== space) ?? left.at(-1);
  if (next === undefined) return null;
  const shown = others.filter((tab) => tab.spaceKey === next);
  const landed = shown.find((tab) => tab.key === remembered[next]) ?? shown[0];
  return landed === undefined ? null : selectionOf(landed);
}

/** What the person is told when a tab shares its id with another, so the picked one cannot be told apart (#5388). */
export const TAB_NOT_TOLD_APART =
  "This tab could not be told apart from another with the same id, so it was not closed.";

/** The id two tabs sharing a key are told apart by (their spot), or undefined when the key is already unique (#5388). */
export const tabInstanceOf = (tab: Pick<LayoutTab, "key" | "spot">): string | undefined =>
  tab.spot !== undefined && tab.spot.of > 1 ? `${tab.key}#${tab.spot.of}.${tab.spot.at}` : undefined;

/** What the strip and close callbacks name a tab by: its instance when its key is shared, else its key (#5388). */
export const tabInstance = (tab: Pick<LayoutTab, "key" | "spot">): string => tabInstanceOf(tab) ?? tab.key;

/** The one tab `id` names: an instance first, else a key while only one tab has it (#5388). */
export function findTabByKeyOrInstance<T extends Pick<LayoutTab, "key" | "spot">>(
  tabs: readonly T[],
  id: string,
): T | undefined {
  const exact = tabs.find((tab) => tabInstanceOf(tab) === id);
  if (exact !== undefined) return exact;
  const byKey = tabs.filter((tab) => tab.key === id);
  return byKey.length === 1 ? byKey[0] : undefined;
}

export function findTerminal(tabs: readonly LayoutTab[], address: string): { tab: LayoutTab; pane: LayoutPane } | null {
  for (const tab of tabs) {
    const pane = tab.panes.find((each) => each.address === address);
    if (pane !== undefined) return { tab, pane };
  }
  return null;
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
