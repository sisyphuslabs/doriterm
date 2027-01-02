import { localOf } from "@doriface/protocol";
import { useCallback, type RefObject } from "react";
import { type Axis, freshId } from "@doriface/protocol/layout";
import { tabKey } from "../layout/view.ts";
import { trackFeatureUsed } from "../telemetry/track.ts";
import { type PaneAt, splitWrite, stillInView, transientSplitWrite, written } from "../layout/pane-writes.ts";
import { awayCore, blockFor } from "../layout/borrowed.ts";
import type { LayoutPane, LayoutTab } from "../layout/layout-model.ts";
import { splitLanding } from "./split-landing.ts";
import { PICKED, type Showing } from "./showing.ts";
import type { Layout, PaneTarget } from "./tab-layout.ts";
import type { TabOpening, TabOpeningDeps } from "./use-tab-opening.ts";

export interface SplitDeps {
  readonly active: LayoutTab | null;
  /** The tab in view when a start answers, which can be after the person picked another. */
  readonly activeNow: RefObject<LayoutTab | null>;
  readonly focused: LayoutPane | null;
  readonly tabs: readonly LayoutTab[];
  readonly layoutOf: Layout["layoutOf"];
  readonly show: (key: string, pane: string | null, how?: Showing) => void;
  readonly addTab: TabOpening["addTab"];
  readonly goInstead: TabOpeningDeps["goInstead"];
  readonly keepHere: TabOpeningDeps["keepHere"];
  readonly setFresh: (pane: string) => void;
  readonly told: (message: string) => void;
}

/** Puts a terminal started for a pane beside it. */
export function useSplit({
  active,
  activeNow,
  focused,
  tabs,
  layoutOf,
  show,
  addTab,
  goInstead,
  keepHere,
  setFresh,
  told,
}: SplitDeps): Layout["split"] {
  // A split whose pane closed while its terminal started opens it in a new tab, in view only while the person is still on
  // the tab it was asked from (`asked`, null once that tab closed too): a tab picked meanwhile stays in view (#1763).
  const tabInstead = useCallback(
    (address: string, asked: LayoutTab | null, how: Showing): void => {
      const select = how.select && asked !== null && stillInView(asked, activeNow.current);
      void addTab(address, false, undefined, undefined, { ...how, select });
      told("The pane you split had closed, so the new terminal opened in a new tab.");
    },
    [activeNow, addTab, told],
  );
  return useCallback(
    (axis: Axis, address: string, target?: PaneTarget, made = freshId("p"), how = PICKED): void => {
      const tab = target === undefined ? active : (tabs.find((each) => each.key === target.tab) ?? null);
      // A named pane may not be on screen yet (a split still being written); the document edit finds it.
      const from = target === undefined ? focused : { id: target.pane };
      if (tab === null && target !== undefined) return tabInstead(address, null, how);
      if (tab === null || from === null) return void addTab(address, false, undefined, undefined, how);
      trackFeatureUsed("terminal_split");
      const layout = layoutOf(tab.machine);
      if (layout === undefined || layout.readOnly !== null) return undefined;
      const pane = made;
      // A terminal of another machine whose core names no permanent id cannot be a pane here: it gets its own tab.
      const away = awayCore(address, tab.machine, layoutOf);
      const block = blockFor(pane, address, tab.machine, layoutOf);
      if (away === null || block === null) return void addTab(address, false, undefined, undefined, how);
      const container = freshId("s");
      // Where the document shows the new pane instead of where it was asked, its terminal (or, for the transient tab,
      // the terminal it split) adopted while this write waited (#2122, #2146): the view goes there.
      let adopted: PaneAt | null = null;
      if (tab.transient) {
        const copy = written(tab);
        const space = { id: freshId("spc"), folder: "" };
        const source = localOf(tab.panes[0]?.address ?? "");
        const asked = tabKey(layout.machineId, copy.id);
        void layout
          .edit((doc, trial) => {
            const write = transientSplitWrite(doc, source, localOf(address), copy, { axis, block, container }, space);
            if (trial !== true) adopted = write.instead;
            return write.doc;
          })
          .then((placed) => {
            const there = adopted;
            if (there !== null) goInstead(layout.machineId, { key: asked, pane }, there, null);
            return placed;
          });
        setFresh(pane);
        // The terminal starts asynchronously: a start that answers after the person picked another tab still places
        // its pane here, but their pick stays in view (#1539).
        return show(asked, pane, { ...how, select: stillInView(tab, activeNow.current) });
      }
      // Whether the edit last found the pane gone; a write that failed instead was already reported by `edit`.
      let gone = false;
      void layout
        .edit((doc, trial) => {
          const write = splitWrite(doc, tab.id, from.id, localOf(address), { axis, block, container }, away);
          if (trial !== true) ({ gone, instead: adopted } = write);
          return write.doc;
        })
        .then((placed) => {
          const there = adopted;
          if (there !== null) {
            goInstead(layout.machineId, { key: tab.key, pane }, there, from.id);
            return placed;
          }
          const landing = splitLanding(placed, gone);
          if (landing === "own-tab") tabInstead(address, tab, how);
          if (landing === "here") keepHere(address, how);
          return placed;
        });
      setFresh(pane);
      // The terminal starts asynchronously: a start that answers after the person picked another tab still places
      // its pane in this tab, but their pick stays in view (#1539).
      return show(tab.key, pane, { ...how, select: stillInView(tab, activeNow.current) });
    },
    [active, activeNow, addTab, focused, goInstead, keepHere, layoutOf, setFresh, show, tabInstead, tabs],
  );
}
