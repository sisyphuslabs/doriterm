import type { JsonObject, Terminal } from "@doriface/protocol";
import { docSpaces, freshId, type NewSpace } from "@doriface/protocol/layout";
import { type SetStateAction, useCallback } from "react";
import { spaceKey, tabKey } from "../layout/view.ts";
import { findTerminal, keepTransient, localOf, type LayoutTab } from "./layout-model.ts";
import { machineOf } from "./model.ts";
import { apartWrite, newTabWrite, type PaneAt, terminalRow, written } from "./pane-writes.ts";
import { guessedSpace, placeOf } from "./placement.ts";
import type { MachineLayout } from "./use-layout-docs.ts";
import { useStableCallback } from "./use-stable-callback.ts";

/** What useLayout hands the tab-opening callbacks: its view of the layouts and how it shows a pane. */
export interface TabOpeningDeps {
  readonly active: LayoutTab | null;
  readonly tabs: readonly LayoutTab[];
  readonly terminals: readonly Terminal[];
  /** Each callback reads the latest one: see `layoutNow` in useTabOpening. */
  readonly layoutOf: (machine: string | null) => MachineLayout | undefined;
  readonly show: (key: string, pane: string | null, select?: boolean) => void;
  readonly goInstead: (
    machineId: string | null,
    asked: { readonly key: string; readonly pane: string },
    there: PaneAt,
    back: string | null,
  ) => void;
  readonly keepHere: (address: string, select: boolean) => void;
  readonly setLoose: (change: SetStateAction<readonly string[]>) => void;
}

export interface TabOpening {
  readonly addTab: (
    address: string,
    newSpace?: boolean,
    into?: string,
    placed?: (doc: JsonObject | null, makeId: (prefix: "spc") => string) => NewSpace,
    select?: boolean,
  ) => Promise<unknown>;
  /** Settles once its tab's write has been saved or refused (at once when nothing is written). */
  readonly openTerminal: (address: string, newSpace?: boolean, space?: string) => Promise<unknown>;
  readonly placeTerminal: (address: string) => Promise<unknown>;
}

/** Set while a started terminal is placed (see `placeStarted`). */
let placing: "in view" | "behind" | null = null;

/** Whether a started terminal is being placed now: what that shows is the start's doing, not a pick of the person's. */
export const placingStart = (): boolean => placing !== null;

/** Whether it is placed behind what the person went to since. */
export const placingBehind = (): boolean => placing === "behind";

/**
 * Runs `place` for a terminal whose run has answered. A run can answer long after it was asked: once the person has
 * gone to something else since (`behind`), that stays on screen and the terminal's tab opens behind it.
 */
export function placeStarted(place: () => void, behind: boolean): void {
  placing = behind ? "behind" : "in view";
  try {
    place();
  } finally {
    placing = null;
  }
}

/** Opening a terminal in a tab: appended to the space in view, a named space, or where its labels place it. */
export function useTabOpening({
  active,
  tabs,
  terminals,
  layoutOf,
  show,
  goInstead,
  keepHere,
  setLoose,
}: TabOpeningDeps): TabOpening {
  // A start places its terminal with the callbacks of the render it was asked from (useMachineRuns), so the transient tab
  // its run shows meanwhile is not found. Whether a machine takes the tab is read when the run answers, not when it was
  // asked: a layout still loading at the click and read since takes it, and the tab is written, not kept on this screen
  // as a loose tab whose view, mounted afresh, would drop the one the keys went to (#381).
  const layoutNow = useStableCallback(layoutOf);
  /** The first live terminal shown alone, written to its own machine's layout, or kept on this screen when it takes none. */
  const keepApart = useCallback(
    (tab: LayoutTab): void => {
      const own = layoutNow(tab.machine);
      const address = tab.panes[0]?.address ?? "";
      if (own === undefined || own.readOnly !== null) {
        return setLoose((prev) => (prev.includes(address) ? prev : [...prev, address]));
      }
      const kept = written(tab);
      const space = { id: freshId("spc"), folder: "" };
      void own.edit((doc) => apartWrite(doc, localOf(address), kept, space));
    },
    [layoutNow, setLoose],
  );

  const addTab = useCallback(
    (
      address: string,
      newSpace = false,
      into?: string,
      placed?: (doc: JsonObject | null, makeId: (prefix: "spc") => string) => NewSpace,
      select = true,
    ): Promise<unknown> => {
      const machine = machineOf(address) ?? null;
      const layout = layoutNow(machine);
      const inView = select && !placingBehind();
      const writable = layout !== undefined && layout.readOnly === null;
      // A tab placed by its terminal's labels never takes the transient tab with it: that one keeps a space of its own.
      const transient = keepTransient(active, address, writable);
      const fate = placed !== undefined && transient !== null ? "apart" : transient;
      if (fate === "apart" && active !== null) keepApart(active);
      if (layout === undefined || layout.readOnly !== null) {
        keepHere(address, inView);
        return Promise.resolve();
      }
      const id = freshId("tb");
      const pane = freshId("p");
      const tab: JsonObject = { id, name: "", root: terminalRow(id, pane, localOf(address)) };
      const kept =
        fate === "with-new" && active !== null
          ? {
              terminal: localOf(active.panes[0]?.address ?? ""),
              tab: written(active),
              follows: !newSpace && into === undefined,
            }
          : null;
      // The selected tab chooses the destination space, never the insertion index (#3424).
      // A terminal of another machine, or one asked for as a new space, starts a space of its own.
      const docSpace =
        into === undefined || layout.doc === null
          ? undefined
          : docSpaces(layout.doc).find((each) => spaceKey(layout.machineId, each.id) === into);
      const named = docSpace?.id ?? null;
      // Only an existing space is worth a guess before the write: a space the write would make gets its id there.
      const guess = guessedSpace(placed, layout.doc);
      const near =
        !newSpace &&
        active !== null &&
        !active.transient &&
        active.machine === machine &&
        (named === null || active.spaceKey === into) &&
        (guess === undefined || active.space === guess.id)
          ? active
          : null;
      const space = guess ?? { id: named ?? near?.space ?? freshId("spc"), folder: "" };
      const asked = tabKey(layout.machineId, id);
      // Where the document already shows the terminal: another device adopted it while this write waited (#2122). A
      // second tab for it is never written; the view asked to show the new tab shows that one instead.
      let adopted: PaneAt | null = null;
      const saving = layout
        .edit((doc) => {
          // A placed tab's space is decided on the document this write lands on, as adoption decides it (#2467).
          const where = placed === undefined ? space : placed(doc, freshId);
          const write = newTabWrite(doc, localOf(address), tab, where, kept);
          adopted = write.instead;
          return write.doc;
        })
        .then((saved) => {
          const there = adopted;
          if (saved) return saved;
          // A write the machine refused (its line down) is told by `failed`; the terminal stays on this screen as a loose
          // tab, kept mounted when the document read back without it (keepMounts), instead of going with that read.
          if (there === null) {
            setLoose((prev) => (prev.includes(address) ? prev : [...prev, address]));
            return saved;
          }
          goInstead(layout.machineId, { key: asked, pane }, there, null);
          return saved;
        });
      show(asked, pane, inView);
      return saving;
    },
    [active, goInstead, keepApart, keepHere, layoutNow, setLoose, show],
  );

  const openTerminal = useCallback(
    (address: string, newSpace = false, space?: string): Promise<unknown> => {
      const found = findTerminal(tabs, address);
      if (found === null) return addTab(address, newSpace, space);
      show(found.tab.key, found.pane.id);
      return Promise.resolve();
    },
    [addTab, show, tabs],
  );
  const placeTerminal = useCallback(
    (address: string): Promise<unknown> => {
      const found = findTerminal(tabs, address);
      if (found !== null) {
        show(found.tab.key, found.pane.id);
        return Promise.resolve();
      }
      const terminal = terminals.find((each) => each.address === address);
      const layout = layoutNow(machineOf(address) ?? null);
      if (terminal === undefined || layout === undefined) return addTab(address);
      return addTab(address, false, undefined, (doc, makeId) => placeOf(doc, terminal, makeId));
    },
    [addTab, layoutNow, show, tabs, terminals],
  );
  return { addTab, openTerminal, placeTerminal };
}
