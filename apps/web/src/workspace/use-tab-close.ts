import { removeTab, tabsOf } from "@doriface/protocol/layout";
import { type Dispatch, type SetStateAction, useCallback } from "react";
import type { View } from "../layout/view.ts";
import { afterClosing, findTerminal, type LayoutTab } from "./layout-model.ts";
import { expectToGo } from "./session-actions.ts";
import { type DropTarget, type Leaving, useDropPane } from "./use-drop-pane.ts";

export interface TabClose {
  /** Takes the terminal's pane out of its tab, and the tab when it was the last pane; the terminal is untouched. */
  readonly dropPane: (address: string) => void;
  readonly closeTab: (key: string) => void;
}

const noUndo = (): void => undefined;

/**
 * Closing panes and tabs from this screen. A tab in view that closes leaves the tab herdr-app would show in view
 * (afterClosing), so the keyboard lands in a terminal that is left rather than in the first tab.
 * That switch is part of the close's edit: a write that fails puts the tab back, and the view with it.
 */
export function useTabClose(
  tabs: readonly LayoutTab[],
  active: LayoutTab | null,
  /** The tab each space showed last, which a space comes back on when the closed tab's space goes. */
  remembered: Readonly<Record<string, string>>,
  layoutOf: (machine: string | null) => DropTarget | undefined,
  setLoose: Dispatch<SetStateAction<readonly string[]>>,
  setView: Dispatch<SetStateAction<View>>,
  /** Moves focus off a pane as its drop goes out, and returns how to undo that when the write fails. */
  leavePane: (leaving: Leaving) => () => void,
): TabClose {
  // Returns how to undo the switch: the closed tab comes back into view only while the tab it handed the view to is
  // still the one in view, so a tab the person chose since is kept.
  const leave = useCallback(
    (key: string): (() => void) => {
      if (active?.key !== key) return noUndo;
      const next = afterClosing(tabs, key, remembered);
      setView((prev) => ({ ...prev, active: next }));
      return () => setView((prev) => (prev.active === next ? { ...prev, active: key } : prev));
    },
    [active, remembered, setView, tabs],
  );

  // A tab's last pane takes the tab with it, so the tab leaves the view as that drop goes out, not before a deferred one
  // runs, and comes back with the pane when the write fails.
  const leaveWithTab = useCallback(
    (leaving: Leaving): (() => void) => {
      const undoPane = leavePane(leaving);
      const undoTab = leaving.tab.panes.length === 1 ? leave(leaving.tab.key) : noUndo;
      return () => {
        undoTab();
        undoPane();
      };
    },
    [leave, leavePane],
  );

  const dropFromDoc = useDropPane(tabs, layoutOf, setLoose, leaveWithTab);
  const dropPane = useCallback(
    (address: string): void => {
      const found = findTerminal(tabs, address);
      dropFromDoc(address);
      // A tab of this screen's own has no write to refuse: it leaves the view at once, as before.
      if (found?.tab.transient === true && found.tab.panes.length === 1) leave(found.tab.key);
    },
    [dropFromDoc, leave, tabs],
  );

  const closeTab = useCallback(
    (key: string): void => {
      const tab = tabs.find((each) => each.key === key);
      if (tab === undefined) return;
      for (const { address } of tab.panes) if (address !== null) expectToGo(address);
      const undo = leave(key);
      // A closed document tab takes this screen's own tab for its terminals with it (see useDropPane), or that one would
      // show them again in its place.
      const closed = new Set(tab.panes.map((pane) => pane.address));
      setLoose((prev) => prev.filter((address) => !closed.has(address)));
      if (tab.transient) return;
      // Whether the edit last found the tab already out of the document: nothing is written, and it stays gone.
      let gone = false;
      void layoutOf(tab.machine)
        ?.edit((doc, trial) => {
          const out = doc === null || !tabsOf(doc).some((each) => each.id === tab.id);
          if (trial !== true) gone = out;
          return doc === null || out ? null : removeTab(doc, tab.id);
        })
        .then((written) => {
          if (!written && !gone) undo();
          return written;
        });
    },
    [layoutOf, leave, setLoose, tabs],
  );

  return { dropPane, closeTab };
}
