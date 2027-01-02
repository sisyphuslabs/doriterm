import { useCommittedRef } from "@doriface/ui";
import type { Terminal } from "@doriface/protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { docSpaces } from "@doriface/protocol/layout";
import { spaceKey, tabKey } from "../layout/view.ts";
import { type PaneAt, viewInstead } from "../layout/pane-writes.ts";
import { buildTabs, spaceTabs } from "../layout/build-tabs.ts";
import { landingPane, pick, selectionOf } from "../layout/pick-tab.ts";
import { layoutIds, looseKey } from "../layout/terminal-ids.ts";
import { TRANSIENT } from "../layout/layout-model.ts";
import { keepMounts, newMounts } from "../layout/mounts.ts";
import { usePaneMoves } from "./use-pane-moves.ts";
import { useTabClose } from "./use-tab-close.ts";
import { useTabOpening } from "./use-tab-opening.ts";
import { usePanels } from "../panels/use-panels.ts";
import { useTabMoves } from "./use-tab-moves.ts";
import { useTerminalDrops } from "./use-terminal-drops.ts";
import { PICKED } from "./showing.ts";
import { layoutsRestored, type MachineLayout, unreadLayouts } from "../layout/use-layout-docs.ts";
import type { Layout } from "./tab-layout.ts";
import { useKeptView } from "./use-kept-view.ts";
import { useLooseTabs } from "./use-loose-tabs.ts";
import { useLayoutEdits } from "./use-layout-edits.ts";
import { useSplit } from "./use-split.ts";
import { useTabEdits } from "./use-tab-edits.ts";
import { HISTORY, useLeavePane } from "./use-leave-pane.ts";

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
  /** Notes a panel the person opened (`TypeAhead.wentToPanel`), so a start still waiting opens behind it. */
  wentToPanel: () => void = () => undefined,
): Layout {
  const ids = useMemo(() => layoutIds(layouts), [layouts]);
  const idsNow = useCommittedRef(ids);
  const { view, setView, seen, remember } = useKeptView(core, ids, idsNow, unsaved);
  const { loose, setLoose } = useLooseTabs(core, ids, idsNow);
  const [fresh, setFresh] = useState<string | null>(null);
  const [claimed, setClaimed] = useState<string | null>(null);
  const [spacePicked, setSpacePicked] = useState<string | null>(null);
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
  // Panes focused per tab, oldest first, as herdr-app's `before`: moving focus prefers the pane left last. Every change
  // to it comes with one of the view or the document, which draws it.
  const [history] = useState(() => new Map<string, string[]>());
  const inView = chosenSpace === null ? view : { ...view, space: chosenSpace };
  const { active, focused, zoomed } = pick(tabs, inView, fresh, history);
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
  const { byMachine, layoutOf } = useLayoutEdits(layouts, linkUp, failed);
  const picked = useCommittedRef({ tabs, focused: view.focused });
  // How often a tab, a pane or a space was picked: focus that waits for a write goes only where nothing was picked since.
  const picks = useRef(0);
  const nextPick = useCallback((): (() => boolean) => {
    const mine = (picks.current += 1);
    return () => picks.current === mine;
  }, []);
  const show = useCallback(
    (key: string, pane: string | null, { select, claims } = PICKED, into?: string): void => {
      // Picking a tab claims the pane it focuses, so that terminal takes the keyboard from the tab left behind (#1704).
      // A pane placed in a tab that is not shown (`select` false: a late split, #1539) claims nothing, so the tab in
      // view keeps the keyboard (#3970).
      const landing = pane ?? landingPane(picked.current.tabs, picked.current.focused, key, history);
      const tab = select ? picked.current.tabs.find((each) => each.key === key) : undefined;
      const selected = tab === undefined ? key : selectionOf(tab);
      if (select) nextPick();
      if (select) setSpacePicked(tab?.spaceKey ?? into ?? null);
      if (select && landing !== null && claims) setClaimed(landing);
      if (pane !== null) {
        const visited = (history.get(key) ?? []).filter((id) => id !== pane);
        history.set(key, [...visited, pane].slice(-HISTORY));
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
    [history, nextPick, picked],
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
    (address: string, how = PICKED): void => {
      setLoose((prev) => (prev.includes(address) ? prev : [...prev, address]));
      const key = looseKey(address, idsNow.current);
      show(key, TRANSIENT, how, key);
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
  const panels = usePanels({ active, tabs, layoutOf, show, focused, told, wentToPanel });
  const selectSpace = useCallback(
    (key: string, how = PICKED): void => {
      const inSpace = tabs.filter((tab) => tab.spaceKey === key);
      const target = inSpace.find((tab) => tab.key === view.spaces[key]) ?? inSpace[0];
      if (target !== undefined) {
        show(target.key, null, how, key);
        return;
      }
      nextPick();
      setSpacePicked(key);
      setView((prev) => (prev.active === null ? prev : { ...prev, active: null }));
    },
    [nextPick, show, tabs, view.spaces],
  );

  const split = useSplit({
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
  });

  const leavePane = useLeavePane(history, focusedIn, setView);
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
    history,
  });
  const drops = useTerminalDrops({
    tabs,
    focused: view.focused,
    history,
    layoutOf,
    show,
    nextPick,
    active: active?.key ?? null,
    told,
  });
  const selectTab = useCallback((key: string): void => show(key, null), [show]);
  const focusPane = useCallback((tab: string, pane: string): void => show(tab, pane), [show]);
  const claimedNow = useCommittedRef(claimed);
  const yieldKeyboard = useCallback((): (() => void) => {
    const was = claimedNow.current;
    setClaimed(null);
    return () => setClaimed((now) => now ?? was);
  }, [claimedNow]);
  const { moveTab, lastMove } = useTabMoves(shown, layoutOf);
  const { renameTab, pinTab, closeSetOf } = useTabEdits(tabs, byMachine);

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
    yieldKeyboard,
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
