import type { Axis } from "@doriface/protocol/layout";
import type { Seen } from "../layout/view.ts";
import type { LayoutPane, LayoutTab } from "../layout/layout-model.ts";
import type { PaneMoves } from "./use-pane-moves.ts";
import type { TabMove } from "./tab-order.ts";
import type { Panels } from "../panels/use-panels.ts";
import type { TerminalDrops } from "./use-terminal-drops.ts";
import type { Showing } from "./showing.ts";
import type { MachineLayout, UnreadLayout } from "../layout/use-layout-docs.ts";

export interface Layout extends PaneMoves, TerminalDrops {
  /** Every tab of every machine's document, and this screen's own. */
  readonly tabs: readonly LayoutTab[];
  /** The tab bar's tabs: the selected space's (the space of the tab in view, or an empty space the person picked), in their document's order (#404). */
  readonly shown: readonly LayoutTab[];
  /** The space the person is looking at: the tab in view's, or an empty space they picked from the sidebar (#5378). */
  readonly selectedSpace: string | null;
  /** Shows the space `key` (`spaceKey`) on the tab it showed last, else its first tab; an empty space is shown as itself. */
  readonly selectSpace: (key: string, how?: Showing) => void;
  readonly active: LayoutTab | null;
  readonly focused: LayoutPane | null;
  readonly zoomed: string | null;
  readonly selectTab: (key: string) => void;
  readonly focusPane: (tab: string, pane: string) => void;
  /**
   * Focuses the pane that shows the terminal, or appends a new tab to the selected space,
   * when the terminal is on that space's machine; else, or with `newSpace`, as the first tab of a new space. With `space`
   * (a `spaceKey` of the terminal's machine) the new tab goes into that space, also one with no tab to select.
   */
  /** Settles once its tab's write has been saved or refused (at once when nothing is written). */
  readonly openTerminal: (address: string, newSpace?: boolean, space?: string, how?: Showing) => Promise<unknown>;
  /**
   * Focuses the pane that shows the terminal, or opens it in a new tab in the space adoption would put it in (`placeOf`:
   * its labels, else its folder, else Home), so an agent picked from a list before its adoption lands where it belongs.
   */
  readonly placeTerminal: (address: string) => Promise<unknown>;
  readonly openPanel: Panels["openPanel"];
  readonly layoutOf: (machine: string | null) => MachineLayout | undefined;
  readonly closePanel: Panels["closePanel"];
  readonly setPanelProps: Panels["setPanelProps"];
  readonly answerGrant: Panels["answerGrant"];
  readonly editHold: Panels["editHold"];
  readonly takeBack: Panels["takeBack"];
  /** Puts a terminal started for a pane (the focused one unless `target` names another) beside it, and focuses it. */
  readonly split: (axis: Axis, address: string, target?: PaneTarget, pane?: string, how?: Showing) => void;
  /** Takes the terminal's pane out of its tab, and the tab when it was the last pane; the terminal is untouched. */
  readonly dropPane: (address: string) => void;
  readonly closeTab: (key: string) => void;
  /** Closes every picked tab in one write, or none when one of them changed on another device (#5388). */
  readonly closeTabSet: (tabs: readonly LayoutTab[]) => void;
  /** The pane this screen split off last, which grows in from the pane it came from. */
  readonly fresh: string | null;
  /**
   * The finishes this screen has already looked at, by terminal address (herdr-app's seen attention in its `view.json`):
   * an agent listed here whose finish that was reads idle instead of done (#611).
   */
  readonly seen: Seen;
  /** Records finishes this screen has shown; a finish already recorded is not written again. */
  readonly remember: (marks: Seen) => void;
  /**
   * The pane this screen last asked for (opened, split, focused, picked its tab): its terminal takes the keyboard as it
   * starts. A pane only another device's layout edit brought or moved here is not one (#332).
   */
  readonly claimed: string | null;
  /**
   * Gives up the claim: the keyboard is held for a terminal asked for since. A pane whose view was still loading then
   * would take it back, as if the person had gone there, and the new terminal would open behind it (#5676). The answered
   * function gives the claim back, for a terminal that did not start, unless another pane has it by then.
   */
  readonly yieldKeyboard: () => () => void;
  /** Moves a tab so it ends at index `to` of `shown`, in its space's document; panes and focus stay as they are. */
  readonly moveTab: (key: string, to: number) => void;
  /**
   * Names a tab in its document, as herdr-app's `tab.rename` ("": named by its focused pane again), so every device shows
   * it; rejects with why when the tab is not in a document that takes edits, or the write fails.
   */
  readonly renameTab: (key: string, name: string) => Promise<void>;
  /**
   * Pins a tab in front of its space's others, or unpins it (#1561): the pin goes in the machine's pins document, which
   * every device reads and herdr-app leaves alone, and the tab moves to its side in the herdr-app document.
   */
  readonly pinTab: (key: string, pinned: boolean) => Promise<void>;
  /** The keys "Close tabs to the right" or "Close other tabs" closes from a tab: never a pinned one (#1561). */
  readonly closeSetOf: (key: string, which: "right" | "others") => readonly string[];
  /** The last tab moved, counted so the strip can say where it went each time, even to the same place twice. */
  readonly lastMove: TabMove | null;
  /**
   * machine.list has answered and every machine's layout has been read, or cannot be: the tabs on screen are all the
   * documents hold, so a tab showing up now is an arrival, not the restored screen.
   */
  readonly restored: boolean;
  /** Connected machines whose saved tabs are not on screen: a read that failed and has not landed since, with why (#2443, #2446). */
  readonly unread: readonly UnreadLayout[];
}

export interface PaneTarget {
  readonly tab: string;
  readonly pane: string;
}
