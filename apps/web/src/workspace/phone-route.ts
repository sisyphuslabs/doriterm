/** Where the phone is (a space screen, an open terminal), from the route alone. */

/**
 * The phone's sections. The bottom bar's Terminals tab holds two of them, the agents (the root, `/`) and the spaces
 * (`?v=spaces`); Files, Changes and Devices are one each (design screens 9 and 10).
 */
export type PhoneSection = "agents" | "spaces" | "files" | "changes" | "devices";

const SECTIONS: readonly PhoneSection[] = ["spaces", "files", "changes", "devices"];

/** The sections the bar's Terminals tab shows. */
export const isTerminalsSection = (section: PhoneSection): boolean => section === "agents" || section === "spaces";

/**
 * The phone's place in the list route: its section (`?v=spaces`, else the agents), the space screen it shows
 * (`?s=<space key>`), the terminal open over it or over the list (`?t=<tab key>`) and the switch sheet open over that
 * terminal (`&sheet=switch`). A screen opened from another keeps the keys of the one it came from, so its Back knows
 * where it goes.
 */
export interface PhoneRoute {
  readonly section: PhoneSection;
  readonly space: string | null;
  readonly terminal: string | null;
  /** Whether the switch sheet is open over the terminal: an entry of its own, so Back closes only the sheet. */
  readonly sheet: boolean;
  /**
   * The space's Files screen (`&fd=`): the folder it shows, from the space's folder, `/` for that folder itself and
   * `/src` for one in it. Only over a space with no terminal open; absent when Files is not open.
   */
  readonly folder?: string;
  /** The file pushed over Files (`&f=`), from the space's folder (`src/deploy.ts`); absent when none is open. */
  readonly file?: string;
  /** The space's Changes screen (`&ch=1`, design screen 10): over a space with no terminal or Files open. */
  readonly changes?: true;
}

export const PHONE_LIST: PhoneRoute = { section: "agents", space: null, terminal: null, sheet: false };

/**
 * Where a bar tab goes: Terminals to the agents (the spaces when already there), Devices to its list, and Files and
 * Changes to the space last opened on this phone, or to their list of spaces to pick one from when none has been.
 */
export function tabTarget(section: PhoneSection, lastSpace: string | null): PhoneRoute {
  const bare = { ...PHONE_LIST, section };
  if (lastSpace === null || (section !== "files" && section !== "changes")) return bare;
  return spaceTarget(section, lastSpace);
}

/** A space picked in Files or Changes opens that space's Files at its folder, or its Changes. */
export const spaceTarget = (section: PhoneSection, space: string): PhoneRoute => {
  const at = { ...PHONE_LIST, section, space };
  if (section === "files") return { ...at, folder: "/" };
  if (section === "changes") return { ...at, changes: true };
  return at;
};

const param = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);

/** The route the list's search params name; anything that is not a non-empty string names nothing. */
export const phoneRoute = (search: {
  readonly v?: unknown;
  readonly s?: unknown;
  readonly t?: unknown;
  readonly sheet?: unknown;
  readonly fd?: unknown;
  readonly f?: unknown;
  readonly ch?: unknown;
}): PhoneRoute => {
  const terminal = param(search.t);
  const space = param(search.s);
  const route: PhoneRoute = {
    section: SECTIONS.find((each) => each === search.v) ?? "agents",
    space,
    terminal,
    // The sheet switches the open terminal's tab: with no terminal open there is nothing for it to sit over.
    sheet: terminal !== null && search.sheet === "switch",
  };
  // Files is a space's, shown when no terminal is over it; a file is pushed over Files only.
  const folder = param(search.fd);
  if (space !== null && terminal === null && folder === null && String(search.ch) === "1")
    return { ...route, changes: true };
  if (space === null || terminal !== null || folder === null || !folder.startsWith("/")) return route;
  const file = param(search.f);
  return file === null ? { ...route, folder } : { ...route, folder, file };
};

/** The list's address for a route: `v`, `s`, `t`, then `sheet`, each URI-encoded; the bare agents list is `/`. */
export function phoneHref(route: PhoneRoute): string {
  const params = [
    ...(route.section === "agents" ? [] : [`v=${route.section}`]),
    ...(route.space === null ? [] : [`s=${encodeURIComponent(route.space)}`]),
    ...(route.space === null || route.terminal !== null || route.folder === undefined
      ? []
      : [
          `fd=${encodeURIComponent(route.folder)}`,
          ...(route.file === undefined ? [] : [`f=${encodeURIComponent(route.file)}`]),
        ]),
    ...(route.changes === true && route.space !== null && route.terminal === null && route.folder === undefined
      ? ["ch=1"]
      : []),
    ...(route.terminal === null ? [] : [`t=${encodeURIComponent(route.terminal)}`]),
    ...(route.sheet && route.terminal !== null ? ["sheet=switch"] : []),
  ];
  return params.length === 0 ? "/" : `/?${params.join("&")}`;
}

/**
 * One level up: the switch sheet closes to its terminal, a terminal to the screen it was opened from (its space, else its
 * section's list), a file to its Files folder, a folder up to the space, a space to its section's list, and the spaces
 * list to the agents.
 */
export function phoneParent(route: PhoneRoute): PhoneRoute {
  if (route.sheet) return { ...route, sheet: false };
  // A space's Files or Changes reached from that bar tab goes back to the tab's list of spaces, the way it came.
  if (route.changes === true) {
    const { changes: _open, ...space } = route;
    return route.section === "changes" ? { ...PHONE_LIST, section: "changes" } : space;
  }
  if (route.section === "files" && route.folder === "/" && route.file === undefined)
    return { ...PHONE_LIST, section: "files" };
  const { folder, file, changes: _changes, ...rest } = route;
  // A file closes to its folder, a folder to the one it is in, and the space's own folder to the space.
  if (file !== undefined && folder !== undefined) return { ...rest, folder };
  if (folder !== undefined) {
    const up = folder.slice(0, folder.lastIndexOf("/"));
    return folder === "/" ? rest : { ...rest, folder: up === "" ? "/" : up };
  }
  if (route.terminal !== null) return { ...route, terminal: null };
  if (route.space !== null) return { ...route, space: null };
  return PHONE_LIST;
}

/**
 * The phone's open terminal lives in the route (`/?t=<key>`), so the list needs no second copy of it. A route that is not
 * the list says nothing about `?t=` — Settings and pairing are mounted over this same workspace (#607) — so it keeps the
 * last terminal the list had open instead of reporting that nothing is open, which unmounted the terminal and reattached
 * it when the sheet closed.
 */
export const phoneOpenKey = (path: string, routeKey: string | null, lastOpen: string | null): string | null =>
  path === "/" ? routeKey : (routeKey ?? lastOpen);

/**
 * The last terminal a `/` route had open, to carry across the routes that are not the list. The list with no `?t=` is
 * one that closed it (Back), so it is forgotten there: a Settings opened afterwards keeps no closed terminal mounted
 * under its sheet, counted as in view (review of #1078).
 */
export const rememberOpenKey = (path: string, routeKey: string | null, lastOpen: string | null): string | null =>
  routeKey ?? (path === "/" ? null : lastOpen);
