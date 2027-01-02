import type { Terminal } from "@doriface/protocol";
import { type Dispatch, type RefObject, type SetStateAction, useLayoutEffect, useRef, useState } from "react";
import { stillClosing } from "./close-set.ts";
import { borrowed, endedWith } from "../layout/borrowed.ts";
import { findTabByKeyOrInstance, findTerminal, TAB_NOT_TOLD_APART, tabInstance } from "../layout/find-tab.ts";
import { type LayoutTab, TRANSIENT } from "../layout/layout-model.ts";
import { expectToGo } from "./session-actions.ts";
import type { SessionAsk } from "./session-context.ts";
import type { Layout } from "./tab-layout.ts";

/** What a close asked of the terminal shown alone does once the tabs change. */
export type HeldClose = "wait" | "close" | "drop";

/**
 * A close of the terminal shown alone (the TRANSIENT tab) while this page's start of it has not settled (`opening`: its
 * run has not answered, so no space holds its tab yet) waits for that answer to place it, then goes ahead as the placed
 * tab's close: a space's last tab asks Close space? as it always does, instead of the shell ending unasked (#2911,
 * #2913). It is bounded by the run: once the run has answered or failed it goes ahead on whatever tab shows the terminal,
 * and it is dropped once the terminal is no longer live.
 */
export function heldClose(
  tabs: readonly LayoutTab[],
  terminals: readonly Pick<Terminal, "address" | "state">[],
  address: string,
  opening: boolean,
): HeldClose {
  if (!terminals.some((terminal) => terminal.address === address && terminal.state === "live")) return "drop";
  const found = findTerminal(tabs, address);
  const placed = found !== null && found.tab.key !== TRANSIENT;
  return placed || !opening ? "close" : "wait";
}

/** What a close of this tab does once it is confirmed: the phone leaving the tab it is showing (#1478). */
export type AfterClose = RefObject<{ readonly key: string; readonly leave: () => void } | null>;

export interface TabClosing {
  /** The tab whose close asks first (CloseTabDialog), and the tabs a close-to-the-right or close-others asks about. */
  readonly closingTab: string | null;
  readonly setClosingTab: Dispatch<SetStateAction<string | null>>;
  readonly closingSet: readonly string[];
  readonly setClosingSet: Dispatch<SetStateAction<readonly string[]>>;
  readonly afterClose: AfterClose;
  readonly lastOfSpace: (tab: LayoutTab | undefined) => boolean;
  /** The close of tab `key` went ahead: what it does afterwards (afterClose) runs now. */
  readonly closed: (key: string) => void;
  readonly closeTab: (key: string) => void;
  readonly closeTabs: (keys: readonly string[]) => void;
  readonly closePane: (address: string) => void;
  /** The terminal whose close waits for its tab to be placed: its tab shows the close as taken. */
  readonly holding: string | null;
}

/** Closing panes and tabs as herdr-app does: what asks first, what goes at once, and what waits for its tab. */
export function useTabClosing(
  layout: Pick<Layout, "tabs" | "closeTab" | "closeTabSet" | "dropPane">,
  terminals: readonly Pick<Terminal, "address" | "state">[],
  setAsk: Dispatch<SetStateAction<SessionAsk | null>>,
  /** Whether this page's start of the terminal has not settled yet (useMachineRuns). */
  opening: (address: string) => boolean,
  /** Says an outcome the person would otherwise have to look for. */
  told: (message: string) => void = () => undefined,
): TabClosing {
  const [closingTab, setClosingTab] = useState<string | null>(null);
  const [closingSet, setClosingSet] = useState<readonly string[]>([]);
  // A set left with nothing to close (its tabs pinned or closed meanwhile, here or on another device) is forgotten, as
  // its question went without an answer: else unpinning one of them later brings that question back (#1916).
  if (closingSet.length > 0 && stillClosing(layout.tabs, closingSet).length === 0) setClosingSet([]);
  const [holding, setHolding] = useState<string | null>(null);
  const pending = useRef<{
    readonly address: string;
    readonly after: AfterClose["current"];
  } | null>(null);
  // A space's last tab takes the space with it, as herdr-app's tab.close: that always asks first (CloseTabDialog).
  const lastOfSpace = (tab: LayoutTab | undefined): boolean =>
    tab !== undefined && !tab.transient && layout.tabs.filter((each) => each.spaceKey === tab.spaceKey).length === 1;
  const afterClose = useRef<{ readonly key: string; readonly leave: () => void } | null>(null);
  const closed = (key: string): void => {
    const after = afterClose.current;
    if (after?.key !== key) return;
    afterClose.current = null;
    after.leave();
  };
  const closeTab = (id: string): void => {
    const tab = findTabByKeyOrInstance(layout.tabs, id);
    if (tab === undefined) {
      // A bare key shared by two tabs cannot say which one: the strip, keys and dialogs name the instance (#5388).
      if (layout.tabs.some((each) => each.key === id)) told(TAB_NOT_TOLD_APART);
      return;
    }
    const identity = tabInstance(tab);
    const alone = tab.key === TRANSIENT ? tab.panes[0]?.address : undefined;
    if (alone != null && opening(alone)) {
      pending.current = { address: alone, after: afterClose.current };
      setHolding(alone);
      return;
    }
    if (lastOfSpace(tab)) return setClosingTab(identity);
    const shown = endedWith(tab);
    const [only] = shown;
    // One terminal to end beside panes borrowed from other machines is still a whole tab to close: the question about
    // that one session would end it and leave the tab standing with the borrowed panes (#3695).
    const mixed = tab.panes.some((pane) => borrowed(tab, pane));
    if (shown.length === 1 && only !== undefined && !mixed) setAsk({ kind: "close", address: only });
    else if (shown.length > 0) setClosingTab(identity);
    else {
      closed(identity);
      layout.closeTab(identity);
    }
  };
  // "Close tabs to the right" and "Close other tabs" (#1561): at once when nothing runs in them, else one question for
  // all of them, as closing one tab of several panes asks once. The keys are tab instances when ids are shared (#5388).
  const closeTabs = (keys: readonly string[]): void => {
    const selected = new Set(keys);
    const closing = layout.tabs.filter((tab) => selected.has(tabInstance(tab)));
    const running = closing.some((tab) => endedWith(tab).length > 0);
    if (running) setClosingSet(closing.map(tabInstance));
    else layout.closeTabSet(closing);
  };
  // A tab's only pane closes as its tab, as herdr-app's pane.close does. A pane borrowed from another machine only
  // leaves the tab: its terminal keeps running and its own machine's layout shows it again (endedWith).
  const closePane = (address: string): void => {
    const found = findTerminal(layout.tabs, address);
    if (found !== null && found.tab.panes.length === 1) closeTab(tabInstance(found.tab));
    else if (found !== null && borrowed(found.tab, found.pane)) {
      expectToGo(address);
      layout.dropPane(address);
      told("Closed the pane. Its terminal keeps running on its own machine.");
    } else setAsk({ kind: "close", address });
  };
  // Stop showing the hold as soon as the terminal is placed or gone. Only the committed
  // layout can consume the pending command, including a placement batched with the close.
  if (holding !== null && heldClose(layout.tabs, terminals, holding, opening(holding)) !== "wait") setHolding(null);
  useLayoutEffect(() => {
    if (holding !== null || pending.current === null) return;
    const { address, after } = pending.current;
    pending.current = null;
    const live = terminals.some((terminal) => terminal.address === address && terminal.state === "live");
    // Each unplaced tab has the same key. Move or release only this close's navigation.
    if (after?.key === TRANSIENT && afterClose.current === after) {
      const found = live ? findTerminal(layout.tabs, address) : null;
      afterClose.current = found === null ? null : { ...after, key: found.tab.key };
    }
    if (live) closePane(address);
  });
  return {
    closingTab,
    setClosingTab,
    closingSet,
    setClosingSet,
    afterClose,
    lastOfSpace,
    closed,
    closeTab,
    closeTabs,
    closePane,
    holding,
  };
}
