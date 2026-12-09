import { useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useRef } from "react";
import { guideStore } from "../pair/first-run-guide.ts";
import { hasLaunchNotice, hasPendingNotice, useLaunchTapPending } from "../push/notice-open.ts";
import { trackFeatureUsed } from "../telemetry/track.ts";
import { keepsPlace, loadPhonePlace, placeStart, savePhonePlace } from "./phone-place.ts";
import {
  PHONE_LIST,
  type PanelPlace,
  type PhoneRoute,
  type PhoneSection,
  phoneHref,
  phoneOpenKey,
  phoneParent,
  phoneRoute,
  rememberOpenKey,
  spaceBackDepth,
} from "./phone-route.ts";
import type { SpaceTab } from "./space-tab-bar.tsx";
import { type MachineIds, tabAddress, tabKey } from "./tab-keys.ts";

/** The phone's navigation: what it shows, from the route, and the moves between its screens. */
export interface PhoneNavigation {
  /** The open terminal's address; null on a desktop, or with none open. */
  readonly open: string | null;
  /** The key of the space whose screen the phone shows (under an open terminal too); null on the list or a desktop. */
  readonly space: string | null;
  /** The section the phone shows, its bottom tab bar's current tab. */
  readonly section: PhoneSection;
  /** Shows a section's list: the bottom tab bar's tabs. */
  readonly showSection: (section: PhoneSection) => void;
  /** Opens a terminal full screen: from a list or a space screen it is one entry more, a switch replaces the entry. */
  readonly show: (address: string) => void;
  /** Opens a space's screen, one entry over the list. */
  readonly showSpace: (key: string) => void;
  /** The Files folder shown over the space screen (`/` for the space's own folder); null when Files is not open. */
  readonly folder: string | null;
  /** The file shown over Files, from the space's folder; null when none is open. */
  readonly file: string | null;
  /** Whether the space's Changes screen is open over it (design screen 10). */
  readonly changes: boolean;
  /** The pane that shows no terminal open over the space in view; null when none is. */
  readonly panel: PanelPlace | null;
  /** Opens a pane that shows no terminal over the space in view, one entry over it. */
  readonly showPanel: (tab: string, pane: string) => void;
  /** The space bar's tabs (Terminals, Files, Changes, Devices) for the space in view. */
  readonly showSpaceTab: (tab: SpaceTab) => void;
  /** Opens Files at a folder of the space in view, one entry over the screen it is opened from. */
  readonly showFolder: (folder: string) => void;
  /** Opens a file of the Files folder in view as its own screen, one entry over Files. */
  readonly showFile: (path: string) => void;
  /** One level up: the screen under this one, never out of the app. */
  readonly back: () => void;
  /** The space screen's Back: to the list, including from root tabs (Files `/`, Changes) or a gone terminal over it. */
  readonly backFromSpace: () => void;
  /** Forgets a space that is no longer listed (closed here or elsewhere), in place: the list shows, no entry is added. */
  readonly dropSpace: () => void;
  /**
   * Whether the space screen in view was reached by a push: only then does it slide in. One shown again under an open
   * terminal's entry (the terminal went away) was not pushed, whichever way the last move went.
   */
  readonly pushed: boolean;
  /** Whether the open terminal was reached by a push (from the list or a space): only then does its screen slide in. */
  readonly terminalPushed: boolean;
  /**
   * Leaves the open terminal, whose tab has closed: to `next` in its place (a switch, replacing its entry), else up to
   * the screen it was opened from (#1478).
   */
  readonly leave: (next: string | null) => void;
  /** Whether the switch sheet is open over the open terminal (`&sheet=switch`). */
  readonly sheet: boolean;
  /** Opens the switch sheet (one entry over its terminal) or closes it (Back off that entry). */
  readonly showSheet: (open: boolean) => void;
}

/**
 * The history entry this page loaded on. Every entry above it was pushed by this page, so Back can pop it; at or below
 * it a pop would leave the app (a cold open on `?t=` or `?s=`), so Back goes to the screen above by address instead. Kept
 * for the document, not the component: a workspace mounted again (a reconnect) has not loaded the page again.
 */
let landed: number | null = null;

/** The history entry the Spaces tab pushed over the agents list: the only one the Agents tab may pop back from. */
let spacesOverAgents: number | null = null;

/**
 * Whether this page has decided where a cold start on the bare list goes (the remembered place, or nowhere), and the
 * address it sent the phone to: the place is kept again only once the route has reached it.
 */
let placeDecided = false;
let restoring: string | null = null;
let saved: string | null = null;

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
export function usePhoneRoute(narrow: boolean, ids: MachineIds): PhoneNavigation {
  const navigate = useNavigate();
  const router = useRouter();
  const search = useRouterState({
    select: (state) =>
      state.location.search as {
        readonly v?: unknown;
        readonly s?: unknown;
        readonly t?: unknown;
        readonly sheet?: unknown;
      },
  });
  const path = useRouterState({ select: (state) => state.location.pathname });
  const index = useRouterState({ select: (state) => state.location.state[ENTRY_INDEX] });
  const under = useRouterState({ select: (state) => state.location.state.phoneUnder ?? null });
  landed ??= index;
  // Whether the last move pushed an entry: a push raises the index; a pop or a Back lowers it, and a replace (a switch
  // inside an open terminal) moves to another place at the same index, so neither slides a screen in.
  const href = useRouterState({ select: (state) => state.location.href });
  const lastIndex = useRef(index);
  const lastHref = useRef(href);
  const forward = useRef(false);
  if (href !== lastHref.current) {
    forward.current = index > lastIndex.current;
    lastIndex.current = index;
    lastHref.current = href;
  }
  const route = phoneRoute(search);
  const listed = path === "/" ? route : PHONE_LIST;
  // Settings and pairing are routes with no terminal or space in them: they say nothing about either, so the last ones
  // the list had stay open under them (the workspace is kept mounted there, #607).
  const lastKey = useRef<string | null>(null);
  const lastSpace = useRef<string | null>(null);
  lastKey.current = rememberOpenKey(path, route.terminal, lastKey.current);
  lastSpace.current = rememberOpenKey(path, route.space, lastSpace.current);
  const key = phoneOpenKey(path, route.terminal, lastKey.current);
  const space = narrow ? phoneOpenKey(path, route.space, lastSpace.current) : null;
  const open = key === null || !narrow ? null : (tabAddress(key, ids) ?? null);
  const go = useCallback(
    (next: PhoneRoute, replace: boolean) => {
      // A push records the place it leaves, the entry now under it; a replace keeps the record of the entry it replaces,
      // because what sits under it has not changed.
      const below = replace ? under : path === "/" ? phoneHref(listed) : null;
      void navigate({ href: phoneHref(next), replace, state: () => (below === null ? {} : { phoneUnder: below }) });
    },
    [listed, navigate, path, under],
  );
  /** History index a pop was already requested from; blocks duplicate pops until history moves (#2229, #3593). */
  const poppingFrom = useRef<number | null>(null);
  if (poppingFrom.current !== null && poppingFrom.current !== index) poppingFrom.current = null;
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
    (address: string) => {
      // Opening a terminal is what the first-run guide is waiting for (#668); this stays even when no entry is pushed.
      guideStore.opened(address, ids);
      trackFeatureUsed("terminal_open");
      // A desktop keeps no history entries of its own: its New tab and its notices are not navigations, and pushing one
      // made Back step through no-op entries and a landing run close the screen behind it.
      if (!narrow) return;
      // From the sheet: its entry goes first, so the switch replaces the terminal's own entry, not the sheet's.
      if (sheetOn) {
        afterSheet.current = address;
        showSheet(false);
        return;
      }
      // Switching inside an open terminal replaces its entry, so one Back still leaves the terminal for where it came from.
      go({ ...listed, terminal: tabKey(address, ids) }, listed.terminal !== null);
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
  const showSpace = useCallback(
    (spaceKey: string) => go({ section: listed.section, space: spaceKey, terminal: null, sheet: false }, false),
    [go, listed.section],
  );
  const showFolder = useCallback(
    (folder: string) => {
      if (listed.space === null || listed.terminal !== null) return;
      go({ section: listed.section, space: listed.space, terminal: null, sheet: false, folder }, false);
    },
    [go, listed.section, listed.space, listed.terminal],
  );
  // Files and Changes are each one entry over the space, so Back from either is the space; one replaces the other, and
  // Terminals is that Back. Devices leaves the space for the lists' own Devices.
  const showSpaceTab = useCallback(
    (tab: SpaceTab) => {
      if (listed.space === null || listed.terminal !== null) return;
      const over = listed.changes === true || listed.folder !== undefined;
      const inSpace = { section: listed.section, space: listed.space, terminal: null, sheet: false };
      if (tab === "terminals") {
        if (over) back();
        return;
      }
      if (tab === "files" && listed.folder !== "/") go({ ...inSpace, folder: "/" }, over);
      if (tab === "changes" && listed.changes !== true) go({ ...inSpace, changes: true }, over);
      if (tab === "devices") go({ section: "devices", space: null, terminal: null, sheet: false }, false);
    },
    [back, go, listed],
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
      // Spaces is one entry over the agents, so the Agents tab goes back down to it rather than stacking another - but
      // only from the very entry the Spaces tab pushed: one that replaced a space gone from under it (dropSpace) has no
      // Agents list below it, so that one is replaced by the agents in place.
      // After a reload `spacesOverAgents` is gone, but the entry's own record of what is under it is not (#1695).
      const overAgents = spacesOverAgents === index || under === phoneHref(PHONE_LIST);
      if (section === "agents" && listed.section !== "agents" && atRoot && overAgents) {
        if (popHistory(-1)) spacesOverAgents = null;
        return;
      }
      if (section === "agents") return go(PHONE_LIST, true);
      // From the agents, Spaces or Devices is entered (one entry); from either of those the other replaces it in place.
      if (listed.section === "agents") spacesOverAgents = index + 1;
      return go({ section, space: null, terminal: null, sheet: false }, listed.section !== "agents");
    },
    [go, index, listed, popHistory, under],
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
  // A cold start on the bare list (the home screen's icon) picks up where the phone was; an address that names a place, a
  // tapped notice, or a page that has already moved, wins. From then on every place the list route reaches is kept.
  const place = phoneHref({ ...listed, sheet: false });
  const launchPending = useLaunchTapPending();
  useEffect(() => {
    if (!narrow || path !== "/") return;
    if (!placeDecided) {
      const remembered = loadPhonePlace();
      const start = placeStart({
        atBareList: place === "/",
        landedHere: landed === index,
        noticePending: hasPendingNotice() || hasLaunchNotice(),
        launchPending,
        remembered: phoneHref(remembered),
      });
      // Nothing is decided, or kept, until an app knows whether a notice launched it.
      if (start === "wait") return;
      placeDecided = true;
      if (start === "restore") {
        restoring = phoneHref(remembered);
        go(remembered, true);
        return;
      }
    }
    if (!keepsPlace(place, restoring !== null)) return;
    restoring = null;
    if (place === saved) return;
    saved = place;
    savePhonePlace(listed);
  }, [go, index, launchPending, listed, narrow, path, place]);
  const dropSpace = useCallback(() => {
    if (path === "/" && listed.space !== null) go({ ...listed, space: null }, true);
  }, [go, listed, path]);
  const leave = useCallback(
    (next: string | null) => {
      if (!narrow) return;
      if (next !== null) show(next);
      else if (sheetOn) {
        upAfterSheet.current = true;
        showSheet(false);
      } else back();
    },
    [back, narrow, sheetOn, show, showSheet],
  );
  const section = narrow ? listed.section : "agents";
  return {
    open,
    space,
    section,
    show,
    showSpace,
    folder: narrow ? (listed.folder ?? null) : null,
    file: narrow ? (listed.file ?? null) : null,
    changes: narrow && listed.changes === true,
    panel: narrow ? (listed.panel ?? null) : null,
    showPanel,
    showSpaceTab,
    showFolder,
    showFile,
    showSection,
    back,
    backFromSpace,
    dropSpace,
    pushed: forward.current && listed.terminal === null,
    terminalPushed: forward.current,
    leave,
    sheet: sheetOn,
    showSheet,
  };
}
