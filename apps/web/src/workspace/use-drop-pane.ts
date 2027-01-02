import { useStableCallback } from "@doriface/ui";
import {
  type DocEdit,
  editTab,
  findTab,
  panesOf,
  pathTo,
  removePane,
  removeTab,
  tabsOf,
} from "@doriface/protocol/layout";
import { type Dispatch, type SetStateAction, useEffect, useEffectEvent, useRef } from "react";
import { findTerminal, TAB_NOT_TOLD_APART } from "../layout/find-tab.ts";
import { type LayoutPane, type LayoutTab } from "../layout/layout-model.ts";

/** One machine's layout as a drop needs it: whether it takes edits now, and the edit. */
export interface DropTarget {
  readonly readOnly: string | null;
  readonly edit: (change: DocEdit) => Promise<boolean>;
}

/**
 * Of the drops waiting for their machine's layout (`pending`), the ones whose layout takes edits now, and the ones whose
 * terminal no tab shows any more (nothing left to drop).
 */
export function writableDrops(
  pending: readonly string[],
  tabs: readonly LayoutTab[],
  writable: (machine: string | null) => boolean,
): { readonly now: readonly string[]; readonly gone: readonly string[] } {
  const now: string[] = [];
  const gone: string[] = [];
  for (const address of pending) {
    const found = findTerminal(tabs, address);
    if (found === null) gone.push(address);
    else if (writable(found.tab.machine)) now.push(address);
  }
  return { now, gone };
}

/** The pane a drop takes out, in the tab it was found in. */
export interface Leaving {
  readonly tab: LayoutTab;
  readonly pane: LayoutPane;
}

/**
 * Takes the terminal's pane out of its tab, and the tab when it was the last pane. A machine whose layout takes no
 * edits yet (still loading after a reconnect, or not connected) gets the drop as soon as it does, so a program that
 * ended while the line was down still closes its pane once the page is back.
 *
 * `leave` runs as the edit goes out, when the document already shows the pane gone, and returns how to undo what it
 * did: a write that fails puts the pane back, so the undo runs then, and the failure is reported by `edit`.
 */
export function useDropPane(
  tabs: readonly LayoutTab[],
  layoutOf: (machine: string | null) => DropTarget | undefined,
  setLoose: Dispatch<SetStateAction<readonly string[]>>,
  leave: (leaving: Leaving) => () => void,
  told: (message: string) => void = () => undefined,
): (address: string) => void {
  const pending = useRef(new Set<string>());
  const dropPane = useStableCallback((address: string): void => {
    const found = findTerminal(tabs, address);
    if (found === null) return;
    // This screen's own tab for the terminal goes too, also one behind the document tab that took the terminal in: an
    // adoption leaves it, unseen, in case its write is refused, and once the document's tab is gone it would show the
    // ended terminal again with nothing left to close it.
    setLoose((prev) => prev.filter((each) => each !== address));
    if (found.tab.transient) return;
    const layout = layoutOf(found.tab.machine);
    if (layout === undefined || layout.readOnly !== null) {
      pending.current.add(address);
      return;
    }
    // Whether the edit last found the pane already out of the document: nothing is written, and it stays gone.
    let goneNow = false;
    const undo = leave(found);
    void layout
      .edit((doc, trial) => {
        const entry = doc === null ? null : findTab(doc, found.tab.id, found.tab.spot);
        const tab = entry?.tab;
        const out = tab !== undefined && pathTo(tab.root, found.pane.id) === null;
        const gone = tab === undefined && (doc === null || !tabsOf(doc).some((each) => each.id === found.tab.id));
        if (trial !== true) goneNow = out || gone;
        if (doc === null || tab === undefined || out) return null;
        // A tab's only pane is its root: removing it leaves no tree at all, so the tab goes with it (#354).
        const root = removePane(tab.root, found.pane.id);
        return root === null || panesOf(root).length === 0
          ? removeTab(doc, found.tab.id, found.tab.spot)
          : editTab(doc, found.tab.id, () => root, found.tab.spot);
      })
      .then((written) => {
        if (!written && !goneNow) {
          undo();
          told(TAB_NOT_TOLD_APART);
        }
        return written;
      });
  });
  const drain = useEffectEvent(() => {
    if (pending.current.size === 0) return;
    const { now, gone } = writableDrops([...pending.current], tabs, (machine) => layoutOf(machine)?.readOnly === null);
    for (const address of gone) pending.current.delete(address);
    for (const address of now) {
      pending.current.delete(address);
      dropPane(address);
    }
  });
  useEffect(() => {
    drain();
  }, [layoutOf, tabs]);
  return dropPane;
}
