import type { AvatarColor } from "@doriface/ui";
import { AVATAR_COLORS } from "@doriface/ui";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { machineOf } from "./model.ts";
import { assignColors, type AgentSort } from "./sidebar-model.ts";
import { guardedLocalStorage } from "../storage/guarded.ts";
import { LocalDocStore } from "../storage/local-doc.ts";
import { spaceKeyOn, storedSpaceKey } from "../layout/view-keys.ts";

/** The sidebar's own choices that outlive a reload: how agents sort, and each space's avatar colour. */
export interface SidebarPrefs {
  readonly sort: AgentSort;
  readonly colors: Readonly<Record<string, AvatarColor>>;
  /** Machines (by permanent core id) whose spaces are folded under their header. */
  readonly collapsed: readonly string[];
  /** Agents (by address) whose sub-agents are folded under their row, on this device (#2746). */
  readonly folded: readonly string[];
}

export const SIDEBAR_KEY = "doriface.sidebar";
const DEFAULT: SidebarPrefs = { sort: "status", colors: {}, collapsed: [], folded: [] };

const strings = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];

const isColor = (value: unknown): value is AvatarColor => AVATAR_COLORS.some((color) => color === value);

export function loadSidebarPrefs(storage: Pick<Storage, "getItem"> = guardedLocalStorage()): SidebarPrefs {
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage.getItem(SIDEBAR_KEY) ?? "null");
  } catch {
    return DEFAULT;
  }
  if (typeof parsed !== "object" || parsed === null) return DEFAULT;
  const sort: unknown = Reflect.get(parsed, "sort");
  const colors: unknown = Reflect.get(parsed, "colors");
  const kept =
    typeof colors === "object" && colors !== null
      ? Object.fromEntries(Object.entries(colors).filter((entry): entry is [string, AvatarColor] => isColor(entry[1])))
      : {};
  return {
    sort: sort === "space" ? "space" : "status",
    colors: kept,
    collapsed: strings(Reflect.get(parsed, "collapsed")),
    folded: strings(Reflect.get(parsed, "folded")),
  };
}

export const sidebarPrefs = new LocalDocStore(SIDEBAR_KEY, loadSidebarPrefs);

/** `list` with `id` in it or not, as `present` says; the rest of the list stays as it is. */
const withMember = (list: readonly string[], id: string, present: boolean): readonly string[] => {
  if (list.includes(id) === present) return list;
  return present ? [...list, id] : list.filter((one) => one !== id);
};

export function useAgentSort(): readonly [AgentSort, (sort: AgentSort) => void] {
  const sort = useSyncExternalStore(sidebarPrefs.subscribe, () => sidebarPrefs.value.sort);
  return [sort, (next) => sidebarPrefs.update(() => ({ sort: next }))];
}

/**
 * The saved colours keyed as this page keys spaces when it goes through `core`. They are saved by permanent machine id
 * (#2537), so a space keeps its colour whichever host the page goes through; a key saved before that, bare, was this
 * host's.
 */
export function colorsOn(saved: Readonly<Record<string, AvatarColor>>, core: string): Record<string, AvatarColor> {
  return Object.fromEntries(Object.entries(saved).map(([key, color]) => [spaceKeyOn(key, core), color]));
}

const storedColors = (colors: Readonly<Record<string, AvatarColor>>, core: string): Record<string, AvatarColor> =>
  Object.fromEntries(Object.entries(colors).map(([key, color]) => [storedSpaceKey(key, core), color]));

/**
 * The colours saved before #2537 (space keys bare for the host the page went through, `space:s1`) rewritten by
 * permanent id as the host this page goes through now, or null when none is left. Read the first time a page knows its
 * core, so an old space keeps its colour through a later route change.
 */
export function colorsByCore(
  saved: Readonly<Record<string, AvatarColor>>,
  core: string,
): Record<string, AvatarColor> | null {
  const bare = Object.keys(saved).filter((key) => storedSpaceKey(key, core) !== key);
  if (core === "" || bare.length === 0) return null;
  return Object.fromEntries(Object.entries(saved).map(([key, color]) => [storedSpaceKey(key, core), color]));
}

/** The colours `next` gives the spaces in `ids` that have none in `saved`, keyed as this page keys spaces. */
function missingColors(
  saved: SidebarPrefs["colors"],
  next: Readonly<Record<string, AvatarColor>>,
  ids: readonly string[],
  core: string,
): Record<string, AvatarColor> {
  const now = colorsOn(saved, core);
  return Object.fromEntries(
    ids.flatMap((id) => (now[id] === undefined && next[id] !== undefined ? [[id, next[id]]] : [])),
  );
}

/** Each listed space's colour; a new space gets one (and the choice is saved) the first time it is listed. */
export function useSpaceColors(ids: readonly string[], core: string): Readonly<Record<string, AvatarColor>> {
  const saved = useSyncExternalStore(sidebarPrefs.subscribe, () => sidebarPrefs.value.colors);
  const migrated = useMemo(() => colorsByCore(saved, core), [saved, core]);
  if (migrated !== null) {
    queueMicrotask(() => {
      if (colorsByCore(sidebarPrefs.value.colors, core) === null) return;
      sidebarPrefs.update((now) => ({ colors: colorsByCore(now.colors, core) ?? now.colors }));
    });
  }
  const shown = useMemo(() => colorsOn(migrated ?? saved, core), [migrated, saved, core]);
  if (ids.every((id) => shown[id] !== undefined)) return shown;
  // Until the page knows the host it goes through, nothing can be saved by permanent id.
  if (core === "") return assignColors(shown, ids);
  // Only a space listed without a colour is written, so a colour kept for a machine not listed now is never dropped
  // and the save settles after one write.
  const next = assignColors(shown, ids);
  queueMicrotask(() => {
    if (Object.keys(missingColors(sidebarPrefs.value.colors, next, ids, core)).length === 0) return;
    sidebarPrefs.update(({ colors }) => ({
      colors: { ...colors, ...storedColors(missingColors(colors, next, ids, core), core) },
    }));
  });
  return next;
}

/**
 * The folded machines with the keys saved before #2531 replaced by permanent core ids, or null when none is left: those
 * named the machine this page reached `local` and the others `machine:<name>`, so a fold followed the routing host.
 */
export function collapsedByCore(
  collapsed: readonly string[],
  machines: readonly { readonly id: string; readonly core: string }[],
): readonly string[] | null {
  const byOldKey = new Map(machines.map((machine) => [machine.id, machine.core]));
  if (!collapsed.some((key) => byOldKey.has(key) && byOldKey.get(key) !== key)) return null;
  return [...new Set(collapsed.map((key) => byOldKey.get(key) ?? key))];
}

/** Whether a machine's spaces are folded (by permanent core id), and the toggle; the choice outlives a reload. */
export function useCollapsed(
  machines: readonly { readonly id: string; readonly core: string }[],
): readonly [readonly string[], (core: string) => void] {
  const saved = useSyncExternalStore(sidebarPrefs.subscribe, () => sidebarPrefs.value.collapsed);
  const migrated = collapsedByCore(saved, machines);
  if (migrated !== null) {
    queueMicrotask(() => {
      if (collapsedByCore(sidebarPrefs.value.collapsed, machines) === null) return;
      sidebarPrefs.update((now) => ({ collapsed: collapsedByCore(now.collapsed, machines) ?? now.collapsed }));
    });
  }
  const collapsed = migrated ?? saved;
  const toggle = (id: string): void => {
    // What the press asks for is read from what this tab shows, so it always changes the row that was pressed.
    const fold = !sidebarPrefs.value.collapsed.includes(id);
    sidebarPrefs.update((now) => ({ collapsed: withMember(now.collapsed, id, fold) }));
  };
  return [collapsed, toggle];
}

/**
 * The folds that are still of a listed agent (`listed`, the live ones), so the saved list cannot grow without bound.
 * Nothing is dropped before the terminal list has loaded: a reload would otherwise wipe every fold before the feed
 * arrives. An added machine's folds wait the same way until its feed lists a terminal in any state (`fed`, every address
 * the feed lists), so one whose terminals arrive later keeps them and one whose agents have all finished does not, but
 * only while it is still in the machine list (`added`, its names; null before machine.list has answered). Gives back
 * `folded` itself when nothing goes.
 */
export function pruneFolded(
  folded: readonly string[],
  listed: ReadonlySet<string>,
  fed: ReadonlySet<string>,
  terminalsLoaded: boolean,
  added: ReadonlySet<string> | null,
): readonly string[] {
  if (!terminalsLoaded) return folded;
  const feeding = new Set([...fed].map(machineOf));
  const waiting = (machine: string | undefined): boolean =>
    machine !== undefined && !feeding.has(machine) && (added === null || added.has(machine));
  const kept = folded.filter((address) => listed.has(address) || waiting(machineOf(address)));
  return kept.length === folded.length ? folded : kept;
}

/**
 * The agents whose sub-agents are folded, and the toggle; the choice outlives a reload, on this device. `listed` is the
 * addresses the Agents list draws and `fed` every address the feed lists: a fold of one that is gone is dropped once
 * the terminals have loaded (`pruneFolded`).
 */
export function useFolded(
  listed: ReadonlySet<string>,
  fed: ReadonlySet<string>,
  terminalsLoaded: boolean,
  added: ReadonlySet<string> | null,
): readonly [readonly string[], (address: string) => void] {
  const folded = useSyncExternalStore(sidebarPrefs.subscribe, () => sidebarPrefs.value.folded);
  useEffect(() => {
    const kept = pruneFolded(sidebarPrefs.value.folded, listed, fed, terminalsLoaded, added);
    if (kept === sidebarPrefs.value.folded) return;
    sidebarPrefs.update((now) => ({ folded: pruneFolded(now.folded, listed, fed, terminalsLoaded, added) }));
  }, [folded, listed, fed, terminalsLoaded, added]);
  const toggle = (address: string): void => {
    const fold = !sidebarPrefs.value.folded.includes(address);
    sidebarPrefs.update((now) => ({ folded: withMember(now.folded, address, fold) }));
  };
  return [folded, toggle];
}
