import { machineOf } from "@doriface/protocol";
import type { View } from "./view.ts";
import { type LayoutPane, type LayoutTab, TRANSIENT } from "./layout-model.ts";
import { tabInstance } from "./find-tab.ts";

export interface Picked {
  readonly active: LayoutTab | null;
  readonly focused: LayoutPane | null;
  readonly zoomed: string | null;
}

/** Panes focused per tab, by the tab's key, oldest first. */
export type FocusHistory = ReadonlyMap<string, readonly string[]>;
const NEVER: FocusHistory = new Map();

/**
 * The pane of `tab` in focus: `remembered` while it is there, else the one used last before it that still is, else the
 * first. A pane goes in more ways than a close here (a close on another device, one the link dropped under), and the
 * keyboard must not land in a terminal the person was not using (#5545).
 */
function paneInFocus(tab: LayoutTab, remembered: string | null | undefined, history: FocusHistory): LayoutPane | null {
  const paneOf = (id: string | null | undefined) => tab.panes.find((pane) => pane.id === id);
  const before = history.get(tab.key)?.findLast((id) => paneOf(id) !== undefined);
  return paneOf(remembered) ?? paneOf(before) ?? tab.panes[0] ?? null;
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
  history: FocusHistory = NEVER,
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
  const focused = paneInFocus(active, remembered, history);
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
export function landingPane(
  tabs: readonly LayoutTab[],
  focused: View["focused"],
  key: string,
  history: FocusHistory,
): string | null {
  const tab = tabs.find((each) => each.key === key) ?? tabs.find((each) => each.mount === key);
  return tab === undefined ? null : (paneInFocus(tab, focused[tab.key], history)?.id ?? null);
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
