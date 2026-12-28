import type { JsonObject } from "@doriface/protocol";
import {
  addTab,
  docSpaces,
  editTab,
  movePane,
  paneNode,
  panesOf,
  placeBeside,
  remoteTerminalBlock,
  removePane,
  removeTab,
  replacePane,
  swapPanes,
  tabsOf,
  terminalBlock,
  withoutField,
  type Node,
} from "@doriface/protocol/layout";
import type { Zone } from "../layout/drop-zone.ts";
import { shownIn } from "./adoption.ts";

/** A terminal dropped on pane `target` of tab `tab`, in the zone the drop was in. */
export interface TerminalDrop {
  readonly tab: string;
  readonly target: string;
  readonly zone: Zone;
}

/** The ids a drop may need: the pane a terminal shown by no pane gets, and the container a split may need. */
export interface FreshIds {
  readonly pane: string;
  readonly container: string;
}

/** What to save, and the pane that shows the dropped terminal once it is saved. */
export interface TerminalDropWrite {
  readonly doc: JsonObject;
  readonly pane: string;
}

const rootOf = (doc: JsonObject, tab: string) => tabsOf(doc).find((each) => each.id === tab)?.root;

function paneIn(doc: JsonObject, tab: string, pane: string): Node | null {
  const root = rootOf(doc, tab);
  return root === undefined ? null : paneNode(root, pane);
}

/** The document without pane `pane` of tab `tab`, and without the tab when that was its only pane. */
export function withoutPane(doc: JsonObject, tab: string, pane: string): JsonObject | null {
  const root = rootOf(doc, tab);
  if (root === undefined) return null;
  return panesOf(root).length === 1 ? removeTab(doc, tab) : editTab(doc, tab, (each) => removePane(each, pane));
}

/**
 * The write that makes `terminal` (as its machine's document names it) a pane of `drop.tab`, as herdr-app's pane drag
 * places a pane: beside the target on an edge, or in its place in the middle. A terminal already in a pane of that tab
 * moves as a dragged pane does; one in another tab leaves it (the tab goes with its last pane) and, in the middle, trades
 * places with the target; one no pane shows yet gets a new pane, and in the middle the target's terminal leaves the tab
 * still running, to be given a tab of its own as any terminal no pane shows. Every pane keeps its id, so no terminal
 * restarts. Null when there is nothing to write: the target is gone, or it already shows the terminal.
 *
 * With `core`, the terminal runs on another machine than the document's (the permanent id of that machine's core, as a
 * borrowed pane names it): it is found and placed as a borrowed pane, and whatever other document showed it is the
 * caller's to take it out of.
 */
export function terminalDropWrite(
  doc: JsonObject | null,
  terminal: string,
  drop: TerminalDrop,
  fresh: FreshIds,
  core?: string,
): TerminalDropWrite | null {
  if (doc === null) return null;
  const { tab, target, zone } = drop;
  const targetNode = paneIn(doc, tab, target);
  if (targetNode === null) return null;
  const from = shownIn(doc, terminal, core);
  if (from?.pane === target) return null;
  if (from !== null && from.tab === tab) {
    const moved = editTab(doc, tab, (root) =>
      zone === "swap" ? swapPanes(root, from.pane, target) : movePane(root, from.pane, target, zone, fresh.container),
    );
    return moved === null ? null : { doc: moved, pane: from.pane };
  }
  if (from === null) {
    const block =
      core === undefined
        ? terminalBlock(fresh.pane, terminal)
        : remoteTerminalBlock(fresh.pane, { machine: core, terminal });
    const placed = editTab(doc, tab, (root) =>
      zone === "swap" ? replacePane(root, target, block) : placeBeside(root, target, zone, block, fresh.container),
    );
    return placed === null ? null : { doc: placed, pane: fresh.pane };
  }
  const moving = paneIn(doc, from.tab, from.pane);
  if (moving === null) return null;
  if (zone === "swap") {
    const here = editTab(doc, tab, (root) => replacePane(root, target, moving));
    const there = here === null ? null : editTab(here, from.tab, (root) => replacePane(root, from.pane, targetNode));
    return there === null ? null : { doc: there, pane: from.pane };
  }
  const left = withoutPane(doc, from.tab, from.pane);
  const placed =
    left === null ? null : editTab(left, tab, (root) => placeBeside(root, target, zone, moving, fresh.container));
  return placed === null ? null : { doc: placed, pane: from.pane };
}

/**
 * The write that docks split tab `source`, dragged from the strip, onto pane `drop.target` of another tab with all its
 * panes, as they are arranged: beside the target on an edge (the source tab goes), or in its place in the middle, where
 * the target takes the source tab's place as its only pane. A tab of one pane brings that pane alone, as a pane dragged by
 * its header lands (a tab of one terminal moves as a dropped terminal does instead, terminalDropWrite). Every pane keeps
 * its id, so no terminal restarts. Null when there is nothing to write: either tab or the target is gone, or the two are
 * one tab.
 */
export function tabDropWrite(
  doc: JsonObject | null,
  source: string,
  drop: TerminalDrop,
  container: string,
): JsonObject | null {
  if (doc === null || source === drop.tab) return null;
  const { tab, target, zone } = drop;
  const root = rootOf(doc, source);
  const targetNode = paneIn(doc, tab, target);
  if (root === undefined || targetNode === null) return null;
  const [only, ...more] = panesOf(root);
  const moving = only !== undefined && more.length === 0 ? paneNode(root, only.id) : root;
  if (moving === null) return null;
  if (zone !== "swap") {
    const left = removeTab(doc, source);
    return left === null ? null : editTab(left, tab, (each) => placeBeside(each, target, zone, moving, container));
  }
  const here = editTab(doc, tab, (each) => replacePane(each, target, moving));
  const alone: Node = { children: [withoutField(targetNode, "size")], id: container, type: "row" };
  return here === null ? null : editTab(here, source, () => alone);
}

/**
 * The tab (by key, of the strip's `shown` tabs in order) a pane leaving tab `key` lands right after as a tab of its own,
 * as paneToTabWrite's addTab places it: after `key`, and never before the last pinned tab. Null when `key` is not shown.
 */
export function landsAfter(
  shown: readonly { readonly key: string; readonly pinned: boolean }[],
  key: string,
): string | null {
  const at = shown.findIndex((each) => each.key === key);
  if (at === -1) return null;
  const pinnedEnd = shown.filter((each) => each.pinned).length;
  return shown[Math.max(at, pinnedEnd - 1)]?.key ?? null;
}

/** What to save when a pane leaves a split tab for a new tab of its own, and that new tab and pane. */
export interface PaneToTabWrite {
  readonly doc: JsonObject | null;
  readonly tab: string;
  readonly pane: string;
}

/**
 * The write that moves pane `pane` out of split tab `tab` into a new tab `newTab` in the same space, right after `tab`
 * (and after pinned tabs), keeping the pane's block node and id so its terminal never restarts. Null when the document,
 * tab, space or pane is gone, or when `tab` holds only one pane (already a tab of its own).
 */
export function paneToTabWrite(
  doc: JsonObject | null,
  tab: string,
  pane: string,
  newTab: string,
  pins?: ReadonlySet<string>,
): PaneToTabWrite | null {
  if (doc === null) return null;
  const source = tabsOf(doc).find((each) => each.id === tab);
  if (source === undefined || panesOf(source.root).length < 2) return null;
  const moving = paneNode(source.root, pane);
  if (moving === null) return null;
  const space = docSpaces(doc).find((each) => each.id === source.space);
  if (space === undefined) return null;
  const left = editTab(doc, tab, (root) => removePane(root, pane));
  if (left === null) return null;
  const created: JsonObject = {
    id: newTab,
    name: "",
    root: { children: [withoutField(moving, "size")], id: newTab, type: "row" },
  };
  const next = addTab(left, { id: space.id, folder: space.folder, name: space.name }, created, tab, pins);
  return { doc: next, tab: newTab, pane };
}
