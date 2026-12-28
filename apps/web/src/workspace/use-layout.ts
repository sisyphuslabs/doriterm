import { useCommittedRef } from "@doriface/ui";
import type { Terminal } from "@doriface/protocol";
import { type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type Axis,
  type DocEdit,
  DocWriteError,
  docSpaces,
  freshId,
  renameTab as renameDocTab,
  pinEdit,
  placePinned,
  type SentWrite,
  UnansweredWriteError,
} from "@doriface/protocol/layout";
import {
  dropPerHostViews,
  loadView,
  rememberSeen,
  saveView,
  spaceKey,
  tabKey,
  type Seen,
  type View,
} from "../layout/view.ts";
import { seenOn, storedSeen, storedView, viewOn } from "../layout/view-keys.ts";
import { trackFeatureUsed } from "../telemetry/track.ts";
import { type PaneAt, splitWrite, stillInView, transientSplitWrite, viewInstead, written } from "./pane-writes.ts";
import {
  awayCore,
  blockFor,
  buildTabs,
  landingPane,
  layoutIds,
  findTabByKeyOrInstance,
  tabInstance,
  localOf,
  looseKey,
  pick,
  spaceTabs,
  TRANSIENT,
  type LayoutPane,
  type LayoutTab,
  keepMounts,
  newMounts,
  selectionOf,
} from "./layout-model.ts";
import { storedTerminalKey, tabAddress, tabKey as terminalKey, terminalKeyOn } from "../layout/tab-keys.ts";
import { usePaneMoves, type PaneMoves } from "./use-pane-moves.ts";
import { splitLanding } from "./split-landing.ts";
import type { TabMove } from "./tab-order.ts";
import type { Leaving } from "./use-drop-pane.ts";
import { useTabClose } from "./use-tab-close.ts";
import { useTabOpening } from "./use-tab-opening.ts";
import { type Panels, usePanels } from "../panels/use-panels.ts";
import { useTabMoves } from "./use-tab-moves.ts";
import { type TerminalDrops, useTerminalDrops } from "./use-terminal-drops.ts";
import { layoutsRestored, type MachineLayout, type UnreadLayout, unreadLayouts } from "./use-layout-docs.ts";

export interface Layout extends PaneMoves, TerminalDrops {
  /** Every tab of every machine's document, and this screen's own. */
  readonly tabs: readonly LayoutTab[];
  /** The tab bar's tabs: the selected space's (the space of the tab in view, or an empty space the person picked), in their document's order (#404). */
  readonly shown: readonly LayoutTab[];
  /** The space the person is looking at: the tab in view's, or an empty space they picked from the sidebar (#5378). */
  readonly selectedSpace: string | null;
  /** Shows the space `key` (`spaceKey`) on the tab it showed last, else its first tab; an empty space is shown as itself. */
  readonly selectSpace: (key: string) => void;
  readonly active: LayoutTab | null;
  readonly focused: LayoutPane | null;
  readonly zoomed: string | null;
  readonly selectTab: (key: string) => void;
  readonly focusPane: (tab: string, pane: string) => void;
  /**
   * Focuses the pane that shows the terminal, or appends a new tab to the selected space,
   * when the terminal is on that space's machine; else, or with `newSpace`, as the first tab of a new space. With `space`
   * (a `spaceKey` of the terminal's machine) the new tab goes into that space, also one with no tab to select. With
   * `select` false the tab in view stays.
   */
  /** Settles once its tab's write has been saved or refused (at once when nothing is written). */
  readonly openTerminal: (address: string, newSpace?: boolean, space?: string, select?: boolean) => Promise<unknown>;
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
  readonly split: (axis: Axis, address: string, target?: PaneTarget, pane?: string) => void;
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

const HISTORY = 32;

/** `now` with `gone` back where it was in `had`: before the first pane that came after it there and is still in `now`. */
function putBack(now: readonly string[], had: readonly string[], gone: string): string[] {
  if (now.includes(gone)) return [...now];
  const after = new Set(had.slice(had.indexOf(gone) + 1));
  const at = now.findIndex((id) => after.has(id));
  return (at === -1 ? [...now, gone] : now.toSpliced(at, 0, gone)).slice(-HISTORY);
}

/** Set while a placement runs without claiming its pane (see `withoutClaim`). */
let placingQuietly = false;

/**
 * Runs `place` (an open, a new tab, a split) without this screen claiming the pane it shows: for a terminal whose start
 * answered after the person moved on, so its view does not take the keyboard from what they turned to (#360).
 */
export function withoutClaim(place: () => void): void {
  placingQuietly = true;
  try {
    place();
  } finally {
    placingQuietly = false;
  }
}

/** An edit caught by a lost link. `sent`: its write the core may have taken all the same, so the replay looks for it. */
interface Pending {
  readonly machine: string | null;
  readonly change: DocEdit;
  interrupted: boolean;
  tries: number;
  sent?: SentWrite;
}

/**
 * Notes the write a refused edit may have left behind, and returns whether the edit may be made again: one that another
 * device's write hides could be made twice, so the person is told instead.
 */
function noteRefusal(pending: Pending, cause: unknown): boolean {
  if (cause instanceof UnansweredWriteError) pending.sent = cause.sent;
  return !(cause instanceof DocWriteError && cause.kind === "unconfirmed");
}

/** How many times an edit the link went down under is made again after the reconnect before it is said to have failed. */
const REPLAY_TRIES = 5;

export function useLayout(
  core: string,
  layouts: readonly MachineLayout[],
  terminals: readonly Terminal[],
  failed: (message: string) => void,
  /** Whether the workspace's link is up now: an edit the link went down under is made again once it is back. */
  linkUp: boolean,
  told: (message: string) => void,
  /** This screen's selected tabs and focus could not be saved for the next reload; said once until a save works again. */
  unsaved: (message: string) => void,
  /** machine.list has answered since the workspace mounted, so every added machine's layout is known. */
  machinesListed = true,
  /** This core's name, for the layout-unread notice (#2446). */
  thisMachine = "",
): Layout {
  const [view, setView] = useState<View>(() => loadView(core));
  const ids = useMemo(() => layoutIds(layouts), [layouts]);
  const idsNow = useCommittedRef(ids);
  const [fresh, setFresh] = useState<string | null>(null);
  const [claimed, setClaimed] = useState<string | null>(null);
  const [spacePicked, setSpacePicked] = useState<string | null>(null);
  // A finish this screen has shown is noted with what it asked from (its turn, or when it finished), so the agent stops
  // asking here and the next finish asks again; one already noted is not written, so looking at an agent stops there.
  // Marks are kept by machine id (#2537): `idsNow` names the machines as this page addresses them when a mark is made.
  const remember = useCallback(
    (marks: Seen): void => setView((prev) => rememberSeen(prev, storedSeen(marks, core, idsNow.current))),
    [core, idsNow],
  );
  // Read through a ref: the toast it raises re-renders the workspace, which must not count as another write.
  const tellUnsaved = useCommittedRef(unsaved);
  const refused = useRef(false);
  const dropped = useRef(false);
  // The route can move mid-session (a drop that reconnects through another host): the view in memory is keyed for the
  // core it was loaded through, so it is re-keyed for the new one before anything is saved under it (#2538 review).
  // Re-keyed during render, not in an effect: no render (and no effect of it) ever sees the old route's keys.
  const [keyedFor, setKeyedFor] = useState(core);
  if (keyedFor !== core) {
    setKeyedFor(core);
    setView((prev) => viewOn(storedView(prev, keyedFor), core));
  }
  useEffect(() => {
    if (keyedFor !== core) return;
    const reason = saveView(core, view);
    if (reason === null) {
      // The per-host views read at load are dropped once the one view has been saved (#2537).
      if (!dropped.current) dropPerHostViews();
      dropped.current = true;
      refused.current = false;
    } else if (!refused.current) {
      refused.current = true;
      tellUnsaved.current(reason);
    }
  }, [core, view, keyedFor, tellUnsaved]);
  // Terminals opened while their machine's layout took no edits; this screen shows them as tabs of its own. Each is kept
  // by what its terminal is remembered by (tab-keys.ts), as a document tab is, so a machine rename moves it to the new
  // address instead of leaving it on one that no longer exists (#459). `setLoose` takes and gives addresses.
  const [looseKeys, setLooseKeys] = useState<readonly string[]>([]);
  // Loose tabs are kept by terminal key, `local:` only on the route through their core: re-keyed with the view (#2538 review).
  const [looseFor, setLooseFor] = useState(core);
  if (looseFor !== core) {
    setLooseFor(core);
    setLooseKeys((keys) => keys.map((key) => terminalKeyOn(storedTerminalKey(key, looseFor), core)));
  }
  const seen = useMemo(() => seenOn(view.seen, core, ids), [view.seen, core, ids]);
  // A mark made before its machine was named kept its address; once the list names it, it is kept by id (#2538 review).
  useEffect(() => {
    setView((prev) => {
      const kept = storedSeen(prev.seen, core, ids);
      return JSON.stringify(kept) === JSON.stringify(prev.seen) ? prev : { ...prev, seen: kept };
    });
  }, [core, ids]);
  const loose = useMemo(
    () =>
      looseKeys.flatMap((key) => {
        const address = tabAddress(key, ids);
        return address === undefined ? [] : [address];
      }),
    [looseKeys, ids],
  );
  const setLoose = useCallback(
    (change: SetStateAction<readonly string[]>): void => {
      setLooseKeys((keys) => {
        const now = idsNow.current;
        const held = keys.map((key) => ({ key, address: tabAddress(key, now) }));
        const before = held.flatMap(({ address }) => (address === undefined ? [] : [address]));
        const after = typeof change === "function" ? change(before) : change;
        const next = new Set(after);
        const previous = new Set(before);
        // A key whose machine machine.list does not name now stays until it does.
        const kept = held.filter(({ address }) => address === undefined || next.has(address)).map(({ key }) => key);
        const added = after.filter((address) => !previous.has(address)).map((address) => terminalKey(address, now));
        return [...kept, ...added];
      });
    },
    [idsNow],
  );
  const [mounts] = useState(newMounts);
  const tabs = useMemo(
    () => keepMounts(buildTabs(layouts, terminals, loose), mounts, ids),
    [layouts, terminals, loose, ids, mounts],
  );
  // The spaces the documents hold, empty ones included: a space picked from the sidebar stays selected while listed.
  const listed = useMemo(() => {
    const keys = new Set<string>();
    for (const tab of tabs) keys.add(tab.spaceKey);
    for (const layout of layouts) {
      if (layout.doc === null) continue;
      for (const each of docSpaces(layout.doc)) keys.add(spaceKey(layout.machineId, each.id));
    }
    return keys;
  }, [tabs, layouts]);
  // The space picked from the sidebar holds while the tab in view lies in it (or none is in view): when another device
  // moves that tab to another space, the space in view follows the tab (#5378).
  const followed = tabs.find((tab) => tab.key === view.active) ?? tabs.find((tab) => tab.mount === view.active);
  const chosenSpace =
    spacePicked !== null && listed.has(spacePicked) && (followed === undefined || followed.spaceKey === spacePicked)
      ? spacePicked
      : null;
  const { active, focused, zoomed } = pick(tabs, chosenSpace === null ? view : { ...view, space: chosenSpace }, fresh);
  const selectedSpace = chosenSpace ?? active?.spaceKey ?? null;
  // Read when a start answers, which can be after the person picked another tab: the tab in view now, not then.
  const activeNow = useCommittedRef(active);
  // A loose tab can inherit the mount of a refused write. Keep selecting it by that mount: the saved tab will inherit
  // the same mount, not the loose key. Only the saved tab has a new key worth remembering across reloads.
  const takenOver =
    active !== null && !active.transient && active.key !== view.active && active.mount === view.active
      ? active.key
      : null;
  useEffect(() => {
    if (takenOver !== null) setView((prev) => ({ ...prev, active: takenOver }));
  }, [takenOver]);
  const shown = useMemo(() => spaceTabs(tabs, selectedSpace), [tabs, selectedSpace]);
  // Each space remembers the tab it showed, so picking the space again brings that tab back (herdr-app's `Space.active`).
  const remembered = active === null ? undefined : view.spaces[active.spaceKey];
  useEffect(() => {
    if (active === null || remembered === active.key) return;
    setView((prev) => ({ ...prev, spaces: { ...prev.spaces, [active.spaceKey]: active.key } }));
  }, [active, remembered]);
  const focusedIn = view.focused;
  // An edit refused because the link went down is made again on the document as the reconnect reads it: a DocEdit is a
  // change to whatever the document holds then, so nothing the person did is lost and nothing asks them to redo it. An
  // edit not refused is still under way, even with the link back: a session carried on over a new socket (contract
  // v1.11) keeps its calls, and making that edit again would swap two panes back or move a divider twice. Only an edit
  // refused on a live link, or refused again after the reconnect, is said to have failed.
  const afterReconnect = useRef<Pending[]>([]);
  // Counts the edits refused, so one refused only after the link is back is made again without waiting for a read.
  const [, setRefusals] = useState(0);
  const inFlight = useRef(new Set<Pending>());
  const linkUpNow = useCommittedRef(linkUp);
  const byMachine = useMemo(() => {
    const index = new Map<string | null, MachineLayout>();
    for (const layout of layouts) if (!index.has(layout.machine)) index.set(layout.machine, layout);
    return index;
  }, [layouts]);
  const layoutOf = useCallback(
    (machine: string | null) => {
      const layout = byMachine.get(machine);
      if (layout === undefined) return undefined;
      const edit = (change: DocEdit): Promise<boolean> => {
        const pending: Pending = { machine, change, interrupted: !linkUpNow.current, tries: 0 };
        inFlight.current.add(pending);
        return layout
          .edit(change)
          .catch((cause: unknown) => {
            if (noteRefusal(pending, cause) && (pending.interrupted || !linkUpNow.current)) {
              afterReconnect.current.push(pending);
              setRefusals((count) => count + 1);
            } else failed(cause instanceof Error ? cause.message : String(cause));
            return false;
          })
          .finally(() => inFlight.current.delete(pending));
      };
      return { ...layout, edit };
    },
    [byMachine, failed, linkUpNow],
  );
  // After every render, not only when a layout changed: an edit refused here goes back on the list after the read it
  // waited for may already have been drawn.
  useEffect(() => {
    if (!linkUp) {
      for (const pending of inFlight.current) pending.interrupted = true;
      return;
    }
    for (const pending of afterReconnect.current.splice(0)) {
      const { machine, change } = pending;
      const layout = byMachine.get(machine);
      // The reconnect reads the document again first: the edit waits until it is loaded and takes edits.
      if (layout === undefined || !layout.loaded || layout.readOnly !== null) afterReconnect.current.push(pending);
      else {
        pending.tries += 1;
        // The session can be back a moment before its documents are read anew: an edit refused then is tried again a few
        // times, each once the document has been read again (LayoutDoc), before it is said to have failed.
        void layout.edit(change, "at once", pending.sent).catch((cause: unknown) => {
          if (noteRefusal(pending, cause) && pending.tries < REPLAY_TRIES) {
            afterReconnect.current.push(pending);
            setRefusals((count) => count + 1);
          } else failed(cause instanceof Error ? cause.message : String(cause));
        });
      }
    }
  });

  // Panes focused per tab, oldest first, as herdr-app's `before`: moving focus prefers the pane left last.
  const history = useRef(new Map<string, string[]>());
  const picked = useCommittedRef({ tabs, focused: view.focused });
  const show = useCallback(
    (key: string, pane: string | null, select = true, into?: string): void => {
      // Picking a tab claims the pane it focuses, so that terminal takes the keyboard from the tab left behind (#1704).
      // A pane placed in a tab that is not shown (`select` false: a late split, #1539) claims nothing, so the tab in
      // view keeps the keyboard (#3970).
      const landing = pane ?? landingPane(picked.current.tabs, picked.current.focused, key);
      const tab = select ? picked.current.tabs.find((each) => each.key === key) : undefined;
      const selected = tab === undefined ? key : selectionOf(tab);
      if (select) setSpacePicked(tab?.spaceKey ?? into ?? null);
      if (select && landing !== null && !placingQuietly) setClaimed(landing);
      if (pane !== null) {
        const visited = (history.current.get(key) ?? []).filter((id) => id !== pane);
        history.current.set(key, [...visited, pane].slice(-HISTORY));
      }
      setView((prev) => {
        // Focus leaving a zoomed pane shows every pane again, as herdr-app and Ghostty unzoom on a focus move or a split,
        // so focus never sits on a pane the zoom hides and a close never acts on one out of view.
        const { [key]: inTab, ...others } = prev.zoomed;
        return {
          ...prev,
          active: select ? selected : prev.active,
          focused: pane === null ? prev.focused : { ...prev.focused, [key]: pane },
          zoomed: pane === null || inTab === undefined || inTab === pane ? prev.zoomed : others,
        };
      });
    },
    [picked],
  );

  /**
   * The pane asked for (`asked`) is shown at `there` in the document of the machine `machineId` instead: its terminal
   * was adopted while the write waited (pane-writes.ts). The view and the keyboard's claim follow it there.
   */
  const goInstead = useCallback(
    (
      machineId: string | null,
      asked: { readonly key: string; readonly pane: string },
      there: PaneAt,
      back: string | null,
    ): void => {
      const at = { key: tabKey(machineId, there.tab), pane: there.pane };
      setClaimed((claim) => (claim === asked.pane ? at.pane : claim));
      if (at.pane !== asked.pane) setFresh((was) => (was === asked.pane ? null : was));
      setSpacePicked(null);
      setView((prev) => viewInstead(prev, asked, at, back));
    },
    [],
  );

  /** A tab of this screen's own for a terminal its machine's layout could not take. */
  const keepHere = useCallback(
    (address: string, select = true): void => {
      setLoose((prev) => (prev.includes(address) ? prev : [...prev, address]));
      const key = looseKey(address, idsNow.current);
      show(key, TRANSIENT, select, key);
    },
    [idsNow, setLoose, show],
  );

  const { addTab, openTerminal, placeTerminal } = useTabOpening({
    active,
    tabs,
    terminals,
    layoutOf,
    show,
    goInstead,
    keepHere,
    setLoose,
  });
  const panels = usePanels({ active, tabs, layoutOf, show, focused, told });
  // A split whose pane closed while its terminal started opens it in a new tab, in view only while the person is still on
  // the tab it was asked from (`asked`, null once that tab closed too): a tab picked meanwhile stays in view (#1763).
  const tabInstead = useCallback(
    (address: string, asked: LayoutTab | null): void => {
      void addTab(address, false, undefined, undefined, asked !== null && stillInView(asked, activeNow.current));
      told("The pane you split had closed, so the new terminal opened in a new tab.");
    },
    [activeNow, addTab, told],
  );
  const selectSpace = useCallback(
    (key: string): void => {
      const inSpace = tabs.filter((tab) => tab.spaceKey === key);
      const target = inSpace.find((tab) => tab.key === view.spaces[key]) ?? inSpace[0];
      if (target !== undefined) {
        show(target.key, null, true, key);
        return;
      }
      setSpacePicked(key);
      setView((prev) => (prev.active === null ? prev : { ...prev, active: null }));
    },
    [show, tabs, view.spaces],
  );

  const split = useCallback(
    (axis: Axis, address: string, target?: PaneTarget, made: string = freshId("p")): void => {
      const tab = target === undefined ? active : (tabs.find((each) => each.key === target.tab) ?? null);
      // A named pane may not be on screen yet (a split still being written); the document edit finds it.
      const from = target === undefined ? focused : { id: target.pane };
      if (tab === null && target !== undefined) return tabInstead(address, null);
      if (tab === null || from === null) return void addTab(address);
      trackFeatureUsed("terminal_split");
      const layout = layoutOf(tab.machine);
      if (layout === undefined || layout.readOnly !== null) return undefined;
      const pane = made;
      // A terminal of another machine whose core names no permanent id cannot be a pane here: it gets its own tab.
      const away = awayCore(address, tab.machine, layoutOf);
      const block = blockFor(pane, address, tab.machine, layoutOf);
      if (away === null || block === null) return void addTab(address);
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
        return show(asked, pane, stillInView(tab, activeNow.current));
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
          if (landing === "own-tab") tabInstead(address, tab);
          if (landing === "here") keepHere(address);
          return placed;
        });
      setFresh(pane);
      // The terminal starts asynchronously: a start that answers after the person picked another tab still places
      // its pane in this tab, but their pick stays in view (#1539).
      return show(tab.key, pane, stillInView(tab, activeNow.current));
    },
    [active, activeNow, addTab, focused, goInstead, keepHere, layoutOf, show, tabInstead, tabs],
  );

  // As herdr-app's remove_pane: focus goes back to the pane focused before the closed one that is still there. A write
  // that fails puts the pane back: in its old place in the focus history, and focus with it only when this took focus
  // off it and nothing has moved focus since.
  const leavePane = useCallback(
    (leaving: Leaving): (() => void) => {
      const key = leaving.tab.key;
      const gone = leaving.pane.id;
      const had = history.current.get(key) ?? [];
      const left = had.filter((id) => id !== gone);
      history.current.set(key, left);
      const here = new Set(leaving.tab.panes.map((pane) => pane.id));
      const before = left.findLast((id) => here.has(id));
      const moved = before !== undefined && focusedIn[key] === gone;
      if (moved)
        setView((prev) =>
          prev.focused[key] === gone ? { ...prev, focused: { ...prev.focused, [key]: before } } : prev,
        );
      return () => {
        if (had.includes(gone)) history.current.set(key, putBack(history.current.get(key) ?? [], had, gone));
        if (moved)
          setView((prev) =>
            prev.focused[key] === before ? { ...prev, focused: { ...prev.focused, [key]: gone } } : prev,
          );
      };
    },
    [focusedIn],
  );
  const { dropPane, closeTab, closeTabSet } = useTabClose(
    tabs,
    active,
    view.spaces,
    layoutOf,
    setLoose,
    setView,
    leavePane,
    told,
  );

  const moves = usePaneMoves({
    active,
    focused,
    layoutOf,
    show,
    setView,
    history: history.current,
  });
  const drops = useTerminalDrops({
    tabs,
    focused: view.focused,
    layoutOf,
    show,
    active: active?.key ?? null,
    told,
  });
  const selectTab = useCallback((key: string): void => show(key, null), [show]);
  const focusPane = useCallback((tab: string, pane: string): void => show(tab, pane), [show]);
  const { moveTab, lastMove } = useTabMoves(shown, layoutOf);
  const renameTab = useCallback(
    async (key: string, name: string): Promise<void> => {
      const tab = tabs.find((each) => each.key === key);
      const layout = tab === undefined ? undefined : byMachine.get(tab.machine);
      if (tab === undefined || tab.transient || layout === undefined) throw new Error("This tab is not saved yet.");
      if (layout.readOnly !== null) throw new Error(layout.readOnly);
      await layout.edit((doc) => (doc === null ? null : renameDocTab(doc, tab.id, name, tab.spot)));
    },
    [byMachine, tabs],
  );
  const pinTab = useCallback(
    async (key: string, pinned: boolean): Promise<void> => {
      const tab = tabs.find((each) => each.key === key);
      const layout = tab === undefined ? undefined : byMachine.get(tab.machine);
      if (tab === undefined || tab.transient || layout === undefined) throw new Error("This tab is not saved yet.");
      if (layout.readOnly !== null) throw new Error(layout.readOnly);
      if (layout.editPins === undefined) throw new Error("The pins of this machine cannot take changes now.");
      const pins = layout.pins ?? new Set<string>();
      const live = tabs.filter((each) => each.machine === tab.machine && !each.transient).map((each) => each.id);
      await Promise.all([
        layout.editPins(pinEdit(live, tab.id, pinned)),
        layout.edit((doc) => (doc === null ? null : placePinned(doc, tab.id, pins))),
      ]);
    },
    [byMachine, tabs],
  );
  const closeSetOf = useCallback(
    (key: string, which: "right" | "others"): readonly string[] => {
      const tab = findTabByKeyOrInstance(tabs, key);
      if (tab === undefined || tab.transient) return [];
      const strip = spaceTabs(tabs, tab.spaceKey);
      const at = strip.indexOf(tab);
      if (at === -1) return [];
      const after = which === "right" ? strip.slice(at + 1) : strip.filter((_, index) => index !== at);
      return after.filter((each) => !each.pinned).map(tabInstance);
    },
    [tabs],
  );

  return {
    tabs,
    shown,
    selectedSpace,
    selectSpace,
    active,
    focused,
    zoomed,
    selectTab,
    focusPane,
    openTerminal,
    placeTerminal,
    ...panels,
    layoutOf,
    split,
    dropPane,
    closeTab,
    closeTabSet,
    fresh,
    claimed,
    seen,
    remember,
    ...moves,
    ...drops,
    moveTab,
    renameTab,
    pinTab,
    closeSetOf,
    lastMove,
    restored: layoutsRestored(machinesListed, layouts),
    unread: unreadLayouts(layouts, thisMachine),
  };
}
