import { useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { guideStore } from "../pair/first-run-guide.ts";
import { trackFeatureUsed } from "../telemetry/track.ts";
import { useEntryRoute } from "./phone-entry-route.ts";
import { usePhonePlace } from "./use-phone-place.ts";
import {
  PHONE_LIST,
  type PhoneRoute,
  type PhoneSection,
  phoneHref,
  phoneParent,
  spaceBackDepth,
} from "../layout/phone-route.ts";
import { type SpaceTab, lastSpaceTab, rememberSpaceTab, spaceTabRoute } from "./space-segment-memory.ts";
import { type MachineIds, storedTerminalKey, tabAddress, tabKey } from "../roster/tab-keys.ts";
import type { Showing } from "./showing.ts";
import type { PhoneNavigation } from "./phone-navigation.ts";

/**
 * The history entry this page loaded on. Every entry above it was pushed by this page, so Back can pop it; at or below
 * it a pop would leave the app (a cold open on `?t=` or `?s=`), so Back goes to the screen above by address instead. Kept
 * for the document, not the component: a workspace mounted again (a reconnect) has not loaded the page again.
 */
let landed: number | null = null;

/** The router's place of an entry in this tab's history (@tanstack/history), counted from the page's first entry. */
const ENTRY_INDEX = "__TSR_index";

/**
 * The phone place of the entry under this one, kept in the entry's own history state when this page pushed it there. A
 * reload forgets which entries the page pushed (`landed` starts again), but not this: Back can still pop down to the
 * screen it goes to instead of replacing this entry with a second copy of it (#1153).
 */
declare module "@tanstack/react-router" {
  interface HistoryState {
    readonly phoneUnder?: string;
  }
}

/**
 * Each phone screen is a history entry (`?s=`, `?t=`), so Android's Back walks up one screen at a time instead of leaving
 * the app, and a reload reopens what was open without pushing a second entry. A desktop keeps no entries of its own.
 */
export function usePhoneRoute(narrow: boolean, ids: MachineIds, core: string): PhoneNavigation {
  const navigate = useNavigate();
  const router = useRouter();
  const path = useRouterState({ select: (state) => state.location.pathname });
  const { listed, under, stale } = useEntryRoute(path, core);
  const index = useRouterState({ select: (state) => state.location.state[ENTRY_INDEX] });
  landed ??= index;
  // Whether the last move pushed an entry: a push raises the index; a pop or a Back lowers it, and a replace (a switch
  // inside an open terminal) moves to another place at the same index, so neither slides a screen in.
  const href = useRouterState({ select: (state) => state.location.href });
  const last = useRef({ index, href, forward: false });
  const moving = path === "/" && href !== last.current.href;
  const forward = moving ? index > last.current.index : last.current.forward;
  useLayoutEffect(() => {
    if (moving) last.current = { index, href, forward };
  }, [moving, index, href, forward]);
  /** Set as the app itself goes to another screen, until that screen is shown (`moves`). */
  const byItself = useRef(false);
  const go = useCallback(
    (next: PhoneRoute, replace: boolean) => {
      // A push records the place it leaves, the entry now under it; a replace keeps the record of the entry it replaces,
      // because what sits under it has not changed.
      const below = replace ? under : path === "/" ? phoneHref(listed) : null;
      const state = () => ({ ...(below === null ? {} : { phoneUnder: below }), phoneCore: core });
      void navigate({ href: phoneHref(next), replace, state });
    },
    [core, listed, navigate, path, under],
  );
  // An entry made through another core (Back after the route moved, or the route moved under it) is written again in
  // place with this core's keys, so Back from it still pops and a reload reads the same space and terminal (#2588).
  useEffect(() => {
    if (path === "/" && stale) go(listed, true);
  }, [go, listed, path, stale]);
  /** History index a pop was already requested from; blocks duplicate pops until history moves (#2229, #3593). */
  const poppingFrom = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (poppingFrom.current !== index) poppingFrom.current = null;
  }, [index]);
  const popHistory = useCallback(
    (delta = -1): boolean => {
      // One pop per history index: a second Back before the first pop lands (rapid double-tap, or a swipe settle racing
      // native popstate) would pop the screen underneath too (#2229, #3593).
      const liveIndex = router.history.location.state[ENTRY_INDEX];
      if (poppingFrom.current === index || liveIndex !== index) return false;
      poppingFrom.current = index;
      if (delta === -1) router.history.back();
      else router.history.go(delta);
      return true;
    },
    [index, router],
  );
  const back = useCallback(() => {
    // Popping is right when this page pushed the entry in this load, and also when the entry under this one is the very
    // screen Back goes to - which a reload forgets in `landed` but not in the entry's own state (#1153).
    const parent = phoneParent(listed);
    if ((landed !== null && index > landed) || under === phoneHref(parent)) popHistory(-1);
    else go(parent, true);
  }, [go, index, listed, popHistory, under]);
  // The sheet's entry is left by a Back, once: what it switches to is shown when that Back has landed on its terminal.
  const sheetClosing = useRef(false);
  const afterSheet = useRef<string | null>(null);
  // Leaving a closed tab with nowhere to switch to, from the sheet: the sheet's Back lands on that tab's own screen first,
  // so the step up to the screen it came from waits for that landing (#1478 review).
  const upAfterSheet = useRef(false);
  /** Set while a Back off a space pops down to the space's own landing entry, which the list then replaces (#2200). */
  const listAfterPop = useRef(false);
  const sheetOn = narrow && path === "/" && listed.sheet;
  const place = phoneHref({ ...listed, sheet: false });
  const wasAt = useRef(place);
  const moveCount = useRef(0);
  const moves = useCallback((): number => moveCount.current, []);
  useLayoutEffect(() => {
    if (wasAt.current === place) return;
    wasAt.current = place;
    if (narrow && !byItself.current) moveCount.current += 1;
    byItself.current = false;
  }, [narrow, place]);
  const showSheet = useCallback(
    (opening: boolean) => {
      if (opening) {
        if (!listed.sheet && listed.terminal !== null) go({ ...listed, sheet: true }, false);
        return;
      }
      if (!listed.sheet || sheetClosing.current) return;
      sheetClosing.current = true;
      back();
    },
    [back, go, listed],
  );
  const show = useCallback(
    (address: string, how?: Showing) => {
      if (how?.select === false) return;
      // Opening a terminal is what the first-run guide is waiting for (#668); this stays even when no entry is pushed.
      guideStore.opened(address, ids);
      trackFeatureUsed("terminal_open");
      // A desktop keeps no history entries of its own: its New tab and its notices are not navigations, and pushing one
      // made Back step through no-op entries and a landing run close the screen behind it.
      if (!narrow) return;
      // The address names the terminal by its permanent key, so a load through another core finds it (#2532).
      const terminal = storedTerminalKey(tabKey(address, ids), ids.core ?? "");
      if (how !== undefined) byItself.current = terminal !== listed.terminal;
      // From the sheet: its entry goes first, so the switch replaces the terminal's own entry, not the sheet's.
      if (sheetOn) {
        afterSheet.current = address;
        showSheet(false);
        return;
      }
      // Switching inside an open terminal replaces its entry, so one Back still leaves the terminal for where it came from.
      go({ ...listed, terminal }, listed.terminal !== null);
    },
    [go, ids, listed, narrow, sheetOn, showSheet],
  );
  useEffect(() => {
    if (sheetOn) return;
    sheetClosing.current = false;
    const next = afterSheet.current;
    afterSheet.current = null;
    // A switch wins over a step up asked for in the same close (an End settling before the sheet's Back lands): the
    // up intent goes with it, so a later Back off the sheet only closes the sheet (#1478 review).
    const up = upAfterSheet.current;
    upAfterSheet.current = false;
    if (next !== null) show(next);
    else if (up) back();
  }, [back, sheetOn, show]);
  // A space reopens on the view it was left on: the segment keeps its choice, as a platform segmented control does.
  const showSpace = useCallback(
    (spaceKey: string) =>
      go(
        spaceTabRoute(
          { section: listed.section, space: spaceKey, terminal: null, sheet: false },
          lastSpaceTab(spaceKey),
        ),
        false,
      ),
    [go, listed.section],
  );
  const showFolder = useCallback(
    (folder: string) => {
      if (listed.space === null || listed.terminal !== null) return;
      go({ section: listed.section, space: listed.space, terminal: null, sheet: false, folder }, false);
    },
    [go, listed.section, listed.space, listed.terminal],
  );
  // The space's views are siblings of one screen, as a platform tab bar's are: a switch replaces the entry in
  // place and is never a step Back walks through, so Back (the app's or the system's) leaves the space from any of them
  // for where the person came from (#3704).
  const showSpaceTab = useCallback(
    (tab: SpaceTab) => {
      if (listed.space === null || listed.terminal !== null) return;
      rememberSpaceTab(listed.space, tab);
      const next = spaceTabRoute({ section: listed.section, space: listed.space, terminal: null, sheet: false }, tab);
      if (phoneHref(next) !== phoneHref(listed)) go(next, true);
    },
    [go, listed],
  );
  const showPanel = useCallback(
    (tab: string, pane: string) => {
      if (listed.space === null || listed.terminal !== null) return;
      go({ section: listed.section, space: listed.space, terminal: null, sheet: false, panel: { tab, pane } }, false);
    },
    [go, listed.section, listed.space, listed.terminal],
  );
  const showFile = useCallback(
    (file: string) => {
      if (listed.folder === undefined || listed.file !== undefined) return;
      go({ ...listed, file }, false);
    },
    [go, listed],
  );
  const showSection = useCallback(
    (section: PhoneSection) => {
      const atRoot = listed.space === null && listed.terminal === null;
      if (section === listed.section && atRoot) return;
      // The lists' tabs are siblings too: a switch replaces the entry in place, never one Back walks through (#3704).
      go(section === "agents" ? PHONE_LIST : { section, space: null, terminal: null, sheet: false }, atRoot);
    },
    [go, listed],
  );
  const backFromSpace = useCallback(() => {
    const over = spaceBackDepth(listed);
    if (over <= 1) return back();
    // Shown over a space (root Files `/`, Changes, or a terminal that went away): those entries sit over the space's,
    // which this page pushed over the list when it is above the landing entry, so Back pops all of them; else the list
    // replaces it.
    const spaceHref = phoneHref({ section: listed.section, space: listed.space, terminal: null, sheet: false });
    if (landed !== null && index - over >= landed) {
      popHistory(-over);
    } else if ((landed !== null && index - over + 1 >= landed) || (over === 2 && under === spaceHref)) {
      // The space's own entry is under this one but not known to be pushed over the list (a cold open, or a reload on the
      // space or on an entry over it): pop down to it, then Back from there, which pops to the list when the space's
      // entry records it, else replaces the space with it - so no Back meets the space, or a copy of the list, again (#2200).
      if (popHistory(1 - over)) listAfterPop.current = true;
    } else go({ section: listed.section, space: null, terminal: null, sheet: false }, true);
  }, [back, go, index, listed, popHistory, under]);
  useEffect(() => {
    if (!listAfterPop.current) return;
    const depth = spaceBackDepth(listed);
    if (depth > 1) return;
    listAfterPop.current = false;
    if (depth === 1) back();
  }, [back, listed]);
  usePhonePlace({ go, core: ids.core, landedHere: landed === index, listed, narrow, path, place });
  const dropSpace = useCallback(() => {
    if (path !== "/" || listed.space === null) return;
    byItself.current = true;
    go({ ...listed, space: null }, true);
  }, [go, listed, path]);
  const leave = useCallback(
    (next: string | null) => {
      if (!narrow) return;
      byItself.current = true;
      if (next !== null) show(next);
      else if (sheetOn) {
        upAfterSheet.current = true;
        showSheet(false);
      } else back();
    },
    [back, narrow, sheetOn, show, showSheet],
  );
  return {
    ...visiblePlace(narrow ? listed : PHONE_LIST, ids),
    show,
    showSpace,
    showPanel,
    showSpaceTab,
    showFolder,
    showFile,
    showSection,
    back,
    backFromSpace,
    dropSpace,
    pushed: forward && listed.terminal === null,
    terminalPushed: forward,
    leave,
    sheet: sheetOn,
    showSheet,
    moves,
  };
}

/** A desktop keeps the current history entry but displays none of its phone screens. */
function visiblePlace(route: PhoneRoute, ids: MachineIds) {
  return {
    open: route.terminal === null ? null : (tabAddress(route.terminal, ids) ?? null),
    space: route.space,
    section: route.section,
    folder: route.folder ?? null,
    file: route.file ?? null,
    changes: route.changes === true,
    panel: route.panel ?? null,
  };
}
