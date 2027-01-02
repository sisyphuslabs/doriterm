import { localOf } from "@doriface/protocol";
import { freshId, moveTabToSpace } from "@doriface/protocol/layout";
import { useCallback } from "react";
import type { Zone } from "../layout/drop-zone.ts";
import { tabKey } from "../layout/view.ts";
import { awayCore } from "../layout/borrowed.ts";
import { findTerminal } from "../layout/find-tab.ts";
import { type FocusHistory, landingPane } from "../layout/pick-tab.ts";
import { type LayoutTab } from "../layout/layout-model.ts";
import type { SpaceDrop } from "./space-drop.tsx";
import { draggedTab } from "./tab-identifiers.ts";
import { paneToTabWrite, tabDropWrite, terminalDropWrite, withoutPane } from "./terminal-drop.ts";
import type { MachineLayout } from "../layout/use-layout-docs.ts";

/** Where a terminal dragged from the sidebar or tab strip lands: pane `pane` of the tab keyed `tab`, in `zone`. */
export interface TerminalDropTarget {
  readonly tab: string;
  readonly pane: string;
  readonly zone: Zone;
}

/** What turns a dragged terminal into a pane, or detaches a split pane back into a tab of its own. */
export interface TerminalDrops {
  /**
   * Whether the tab keyed `tab` takes the terminal as a pane: a tab of a document that takes edits. A terminal of
   * another machine than the tab's lands as a borrowed pane (borrowed.ts), so one view shows panes of several
   * machines; where another machine's document shows it now, that document must take the edit that lets it go.
   */
  readonly takesTerminal: (address: string, tab: string) => boolean;
  /** Whether the tab keyed `tab` takes tab `source`'s panes, dragged from the strip: another tab of the same machine. */
  readonly takesTab: (source: string, tab: string) => boolean;
  /**
   * Makes the terminal a pane at `target` (terminal-drop.ts) and focuses it unless the person picked something meanwhile;
   * true once the write landed. A terminal another machine's document showed leaves that document only after it has
   * landed, so it is never in no tab. One of another machine whose core has no permanent id is refused and said so: its
   * pane could not say where it runs.
   */
  readonly dropTerminal: (address: string, target: TerminalDropTarget) => Promise<boolean>;
  /**
   * Drops tab `key`, dragged from the strip by its pane showing `address`, at `target`: a split tab onto another tab
   * brings all its panes (terminal-drop.ts), and otherwise that one terminal moves as dropTerminal moves it. Focuses that
   * pane; true once the write landed. A tab whose focused pane shows no terminal is dragged as `tabDragItem(key)`.
   */
  readonly dropTab: (key: string, address: string, target: TerminalDropTarget) => Promise<boolean>;
  /**
   * Moves pane `pane` out of split tab `tab` into a new tab in its space, says so, and focuses it only when it had focus;
   * the new tab's key once the write landed, else null.
   */
  readonly detachPane?: (tab: string, pane: string) => Promise<string | null>;
  /** Where tab `key` lands dropped on space `space` (a `spaceKey`), or why it cannot; null on its own space. */
  readonly spaceDrop: (key: string, space: string) => SpaceDrop | null;
  /**
   * Moves tab `key` to the end of space `space` (shown as `name`) and says so, or says why it cannot; focus goes with it
   * only when it was the tab in view. True once the write landed.
   */
  readonly moveToSpace: (key: string, space: string, name: string) => Promise<boolean>;
  /** The terminal address of the focused pane of tab `key`, or null when that pane shows no terminal. */
  readonly focusedTerminalOf?: (key: string) => string | null;
}

export interface TerminalDropsContext {
  readonly tabs: readonly LayoutTab[];
  readonly focused: Readonly<Record<string, string>>;
  /** Panes focused per tab: which one has the focus once the remembered one is gone (#5545). */
  readonly history: FocusHistory;
  readonly layoutOf: (machine: string | null) => MachineLayout | undefined;
  readonly show: (key: string, pane: string | null) => void;
  /**
   * Notes that the person picks what has the focus next; the returned function tells whether that is still their last
   * pick. A write can take a while, and what they picked meanwhile keeps the focus (#5568).
   */
  readonly nextPick: () => () => boolean;
  /** The tab in view. */
  readonly active: string | null;
  /** Says an outcome the person would otherwise have to look for. */
  readonly told: (message: string) => void;
}

/** A tab that takes a drop, with its machine's layout. */
interface Place {
  readonly tab: LayoutTab;
  readonly layout: MachineLayout;
}

/** The pane another machine's document shows a dropped terminal in: where it leaves once it has landed. */
interface Leaving {
  readonly layout: MachineLayout;
  readonly tab: string;
  readonly pane: string;
}

const OTHER_MACHINE = "this space is on another machine, and a tab only moves between spaces of its own machine.";
const NOT_SAVED = "this tab's layout cannot be changed right now.";
const NO_MACHINE_ID =
  "its machine gave no permanent id, so the tab could not say where the terminal runs for every device that reads it.";

export function useTerminalDrops(context: TerminalDropsContext): TerminalDrops {
  const { tabs, focused, history, layoutOf, show, nextPick, active, told } = context;
  const place = useCallback(
    (key: string): Place | null => {
      const tab = tabs.find((each) => each.key === key);
      if (tab === undefined || tab.transient || tab.readOnly !== null) return null;
      const layout = layoutOf(tab.machine);
      return layout === undefined || layout.readOnly !== null ? null : { tab, layout };
    },
    [layoutOf, tabs],
  );
  const writableIn = useCallback(
    (machine: string | null, key: string): Place | null => {
      const found = place(key);
      return found === null || found.tab.machine !== machine ? null : found;
    },
    [place],
  );
  const writable = useCallback(
    (address: string, key: string): (Place & { readonly leaving: Leaving | null }) | null => {
      const found = place(key);
      if (found === null) return null;
      const shown = findTerminal(tabs, address);
      if (shown === null || shown.tab.transient || shown.tab.machine === found.tab.machine)
        return { ...found, leaving: null };
      const from = layoutOf(shown.tab.machine);
      if (shown.tab.readOnly !== null || from === undefined || from.readOnly !== null) return null;
      return { ...found, leaving: { layout: from, tab: shown.tab.id, pane: shown.pane.id } };
    },
    [layoutOf, place, tabs],
  );

  const takesTerminal = useCallback(
    (address: string, key: string): boolean => writable(address, key) !== null,
    [writable],
  );

  const takesTab = useCallback(
    (source: string, key: string): boolean => {
      const from = tabs.find((each) => each.key === source);
      return (
        from !== undefined &&
        source !== key &&
        writableIn(from.machine, source) !== null &&
        writableIn(from.machine, key) !== null
      );
    },
    [tabs, writableIn],
  );

  const dropTerminal = useCallback(
    async (address: string, target: TerminalDropTarget): Promise<boolean> => {
      const landing = writable(address, target.tab);
      if (landing === null) return false;
      const { tab, layout, leaving } = landing;
      // Never a name in its place: another core reading the document would take a name for one of its own machines.
      const core = awayCore(address, tab.machine, layoutOf);
      if (core === null) {
        told(`Can't bring it into this tab: ${NO_MACHINE_ID}`);
        return false;
      }
      const drop = { tab: tab.id, target: target.pane, zone: target.zone };
      const fresh = { pane: freshId("p"), container: freshId("s") };
      let shown: string | null = null;
      const lastPick = nextPick();
      const written = await layout.edit((doc, trial) => {
        const write = terminalDropWrite(doc, localOf(address), drop, fresh, core);
        if (trial !== true) shown = write?.pane ?? null;
        return write?.doc ?? null;
      });
      if (written && shown !== null && lastPick()) show(tab.key, shown);
      if (written && leaving !== null)
        void leaving.layout.edit((doc) => (doc === null ? null : withoutPane(doc, leaving.tab, leaving.pane)));
      return written;
    },
    [layoutOf, nextPick, show, told, writable],
  );

  const dropTab = useCallback(
    async (key: string, address: string, target: TerminalDropTarget): Promise<boolean> => {
      const source = tabs.find((each) => each.key === key);
      const whole = draggedTab(address) !== null;
      if (source === undefined || (!whole && (source.panes.length < 2 || key === target.tab)))
        return dropTerminal(address, target);
      if (whole && !takesTab(key, target.tab)) return false;
      const landing = writableIn(source.machine, target.tab);
      const pane = whole
        ? landingPane(tabs, focused, key, history)
        : source.panes.find((each) => each.address === address)?.id;
      if (landing === null || pane == null || source.transient || source.readOnly !== null) return false;
      const drop = { tab: landing.tab.id, target: target.pane, zone: target.zone };
      const container = freshId("s");
      const lastPick = nextPick();
      const written = await landing.layout.edit((doc) => tabDropWrite(doc, source.id, drop, container));
      if (written && lastPick()) show(landing.tab.key, pane);
      return written;
    },
    [dropTerminal, focused, history, nextPick, show, tabs, takesTab, writableIn],
  );

  const detachPane = useCallback(
    async (key: string, pane: string): Promise<string | null> => {
      const tab = tabs.find((each) => each.key === key);
      if (tab === undefined || tab.transient || tab.readOnly !== null || tab.panes.length < 2) return null;
      const layout = layoutOf(tab.machine);
      if (layout === undefined || layout.readOnly !== null) return null;
      // Focus goes with the pane only when it had it: moving another pane out leaves the person where they were.
      const lastPick = landingPane(tabs, focused, key, history) === pane ? nextPick() : null;
      const newTab = freshId("tb");
      let createdTab: string | null = null;
      let createdPane: string | null = null;
      const written = await layout.edit((doc, trial) => {
        const write = paneToTabWrite(doc, tab.id, pane, newTab, layout.pins);
        if (trial !== true) [createdTab, createdPane] = [write?.tab ?? null, write?.pane ?? null];
        return write?.doc ?? null;
      });
      if (!written || createdTab === null || createdPane === null) return null;
      const made = tabKey(layout.machineId, createdTab);
      if (lastPick?.() === true) show(made, createdPane);
      told("Moved to a new tab");
      return made;
    },
    [focused, history, layoutOf, nextPick, show, tabs, told],
  );

  const spaceDrop = useCallback(
    (key: string, space: string): SpaceDrop | null => {
      const tab = tabs.find((each) => each.key === key);
      if (tab === undefined || tab.spaceKey === space) return null;
      const there = tabs.filter((each) => each.spaceKey === space && !each.transient);
      const elsewhere = there.find((each) => each.machine !== tab.machine);
      if (there.length === 0 || elsewhere !== undefined)
        return { kind: "refused", reason: OTHER_MACHINE, line: `on ${elsewhere?.machine ?? "another machine"}` };
      if (tab.transient || tab.readOnly !== null || layoutOf(tab.machine)?.readOnly !== null)
        return { kind: "refused", reason: NOT_SAVED, line: "this tab's layout cannot change right now" };
      // As moveTabToSpace places it: last, or a pinned tab last of the pinned ones.
      return { kind: "lands", index: tab.pinned ? there.filter((each) => each.pinned).length : there.length };
    },
    [layoutOf, tabs],
  );

  const moveToSpace = useCallback(
    async (key: string, space: string, name: string): Promise<boolean> => {
      const drop = spaceDrop(key, space);
      const tab = tabs.find((each) => each.key === key);
      const docSpace = tabs.find((each) => each.spaceKey === space && !each.transient)?.space;
      const layout = tab === undefined ? undefined : layoutOf(tab.machine);
      if (drop === null || tab === undefined) return false;
      if (drop.kind === "refused" || docSpace === undefined || layout === undefined) {
        told(`Can't move to ${name}: ${drop.kind === "refused" ? drop.reason : NOT_SAVED}`);
        return false;
      }
      const lastPick = active === key ? nextPick() : null;
      const written = await layout.edit((doc) =>
        doc === null ? null : moveTabToSpace(doc, tab.id, docSpace, layout.pins, { tab: tab.spot }),
      );
      if (!written) return false;
      if (lastPick?.() === true) show(key, landingPane(tabs, focused, key, history));
      told(`Moved to ${name}`);
      return true;
    },
    [active, focused, history, layoutOf, nextPick, show, spaceDrop, tabs, told],
  );

  const focusedTerminalOf = useCallback(
    (key: string): string | null => {
      const tab = tabs.find((each) => each.key === key);
      if (tab === undefined) return null;
      const paneId = landingPane(tabs, focused, key, history);
      return (tab.panes.find((pane) => pane.id === paneId) ?? tab.panes[0])?.address ?? null;
    },
    [focused, history, tabs],
  );

  return { takesTerminal, takesTab, dropTerminal, dropTab, detachPane, spaceDrop, moveToSpace, focusedTerminalOf };
}
