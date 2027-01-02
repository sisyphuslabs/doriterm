import { isJsonObject, type JsonObject } from "../json.ts";
import { pinnedFirst } from "./pins.ts";
import { sameJson } from "./sent-write.ts";
import { type DocTab, text, EMPTY_ROOT, tabsIn, rawSpaces, storedTabs } from "./document.ts";

export const NO_PINS: ReadonlySet<string> = new Set();

/**
 * Which stored entry among entries sharing an id is the one picked (#5388): its place among them in stored order, how
 * many shared the id then, and the entry as it was stored then. An edit checks the spot against the document it writes,
 * so another device removing, adding, reordering or changing one of them means nothing is written, never the wrong one.
 */
export interface EntrySpot {
  readonly at: number;
  readonly of: number;
  readonly entry: JsonObject;
}

interface RawSpace {
  /** Its index in the stored `spaces` list, unknown entries included. */
  readonly rawAt: number;
  /** Its index among the object spaces (`docSpaces` order). */
  readonly objectAt: number;
  readonly space: JsonObject;
}

export interface RawTab {
  readonly space: RawSpace;
  /** Its index in its space's stored `tabs` list, unknown entries included. */
  readonly rawAt: number;
  readonly tab: JsonObject;
}

export function rawSpaceEntries(doc: JsonObject): readonly RawSpace[] {
  const out: RawSpace[] = [];
  rawSpaces(doc).forEach((entry, rawAt) => {
    if (isJsonObject(entry)) out.push({ rawAt, objectAt: out.length, space: entry });
  });
  return out;
}

function rawTabEntries(doc: JsonObject): readonly RawTab[] {
  return rawSpaceEntries(doc).flatMap((space) => {
    const stored = storedTabs(space.space);
    if (stored === null) return [];
    return stored.flatMap((entry, rawAt) => (isJsonObject(entry) ? [{ space, rawAt, tab: entry }] : []));
  });
}

/**
 * Resolves the one entry `spot` names among `matches` (stored order); null when no spot says which and several share the
 * id, or when the spot no longer names an entry there: a different object, at another place, or with another count.
 */
function pickMatch<T>(matches: readonly T[], entryOf: (each: T) => JsonObject, spot?: EntrySpot): T | null {
  if (spot === undefined) return matches.length === 1 ? (matches[0] ?? null) : null;
  const exact = matches.filter((each) => entryOf(each) === spot.entry);
  if (exact.length === 1) return exact[0] ?? null;
  const at = matches[spot.at];
  if (matches.length === spot.of && at !== undefined && sameJson(entryOf(at), spot.entry)) return at;
  // The only entry with that id before and after another device edited it: still the one picked.
  if (matches.length === 1 && spot.of === 1) return matches[0] ?? null;
  return null;
}

const docSpaceOf = (space: JsonObject): DocSpace => ({
  id: text(space["id"]),
  name: text(space["name"]),
  folder: text(space["folder"]),
  tabs: tabsIn(space).map((tab) => text(tab["id"])),
});

const docTabOf = (tab: JsonObject, space: JsonObject, pins: ReadonlySet<string>): DocTab => {
  const id = text(tab["id"]);
  return {
    id,
    name: text(tab["name"]),
    space: text(space["id"]),
    root: isJsonObject(tab["root"]) ? tab["root"] : EMPTY_ROOT,
    pinned: pins.has(id),
  };
};

/** A space as `docSpaces` lists it, and where it stands among the spaces sharing its id (#5388). */
export interface SpaceEntry {
  readonly space: DocSpace;
  readonly spot: EntrySpot;
}

/** Every space as `docSpaces` lists it, with the spot that names it among spaces sharing its id (#5388). */
export function spaceEntries(doc: JsonObject): readonly SpaceEntry[] {
  const all = rawSpaceEntries(doc);
  return all.map(({ space }) => {
    const id = text(space["id"]);
    const matches = all.filter((each) => text(each.space["id"]) === id);
    return {
      space: docSpaceOf(space),
      spot: {
        at: matches.findIndex((each) => each.space === space),
        of: matches.length,
        entry: space,
      },
    };
  });
}

/** A tab as `tabsOf` lists it, its space's index (`docSpaces` order), and where it stands among tabs sharing its id (#5388). */
export interface TabEntry {
  readonly tab: DocTab;
  readonly space: number;
  readonly spot: EntrySpot;
}

/** Every tab as `tabsOf` lists it, with its space and the spot that names it among tabs sharing its id (#5388). */
export function tabEntries(doc: JsonObject, pins: ReadonlySet<string> = NO_PINS): readonly TabEntry[] {
  const spaces = rawSpaceEntries(doc);
  const tabs = rawTabEntries(doc);
  return spaces.flatMap((space, spaceAt) =>
    pinnedFirst(tabsIn(space.space), pins).map((tab) => {
      const id = text(tab["id"]);
      const matches = tabs.filter((each) => text(each.tab["id"]) === id);
      return {
        tab: docTabOf(tab, space.space, pins),
        space: spaceAt,
        spot: { at: matches.findIndex((each) => each.tab === tab), of: matches.length, entry: tab },
      };
    }),
  );
}

/** The document's tabs; `pins` are the ids the machine's pins document names (`storedPins`). */
export function tabsOf(doc: JsonObject, pins: ReadonlySet<string> = NO_PINS): readonly DocTab[] {
  return tabEntries(doc, pins).map((each) => each.tab);
}

/** The space `spot` names among the spaces with `spaceId` in `doc`; null when it is gone or cannot be told apart (#5388). */
export function findSpace(doc: JsonObject, spaceId: string, spot?: EntrySpot): SpaceEntry | null {
  const all = rawSpaceEntries(doc);
  const matches = all.filter((each) => text(each.space["id"]) === spaceId);
  const picked = pickMatch(matches, (each) => each.space, spot);
  if (picked === null) return null;
  return {
    space: docSpaceOf(picked.space),
    spot: { at: matches.indexOf(picked), of: matches.length, entry: picked.space },
  };
}

/** The tab `spot` names among the tabs with `tabId` in `doc`; null when it is gone or cannot be told apart (#5388). */
export function findTab(
  doc: JsonObject,
  tabId: string,
  spot?: EntrySpot,
  pins: ReadonlySet<string> = NO_PINS,
): TabEntry | null {
  const matches = rawTabEntries(doc).filter((each) => text(each.tab["id"]) === tabId);
  const picked = pickMatch(matches, (each) => each.tab, spot);
  if (picked === null) return null;
  const spaces = rawSpaceEntries(doc);
  return {
    tab: docTabOf(picked.tab, picked.space.space, pins),
    space: spaces.findIndex((each) => each.space === picked.space.space),
    spot: { at: matches.indexOf(picked), of: matches.length, entry: picked.tab },
  };
}

export function locateSpace(doc: JsonObject, spaceId: string, spot?: EntrySpot): RawSpace | null {
  const matches = rawSpaceEntries(doc).filter((each) => text(each.space["id"]) === spaceId);
  return pickMatch(matches, (each) => each.space, spot);
}

export function locateTab(doc: JsonObject, tabId: string, spot?: EntrySpot): RawTab | null {
  const matches = rawTabEntries(doc).filter((each) => text(each.tab["id"]) === tabId);
  return pickMatch(matches, (each) => each.tab, spot);
}

/** A space as the sidebar lists it: its name and folder as saved, and its tabs' ids in their order. */
export interface DocSpace {
  readonly id: string;
  readonly name: string;
  readonly folder: string;
  readonly tabs: readonly string[];
}

export function docSpaces(doc: JsonObject): readonly DocSpace[] {
  return spaceEntries(doc).map((each) => each.space);
}
