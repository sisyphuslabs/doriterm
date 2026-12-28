import { isJsonObject, type JsonObject, type JsonValue } from "../json.ts";
import { problemIn, type Node } from "./node.ts";
import { moveBounds, pinnedFirst } from "./pins.ts";
import { sameJson } from "./sent-write.ts";

/** The core document herdr-app keeps its spaces, tabs and split trees in, one per machine (`doc.get` `on`). */
export const LAYOUT_DOC = "herdr-app";

export type ReadDocument =
  | { readonly kind: "empty" }
  | { readonly kind: "ok"; readonly doc: JsonObject }
  | { readonly kind: "unreadable"; readonly reason: string };

export interface DocTab {
  readonly id: string;
  readonly name: string;
  readonly space: string;
  readonly root: Node;
  /** Pinned in front of its space's other tabs (#1561): named in the machine's pins document. */
  readonly pinned: boolean;
}

const unreadable = (reason: string): ReadDocument => ({ kind: "unreadable", reason });
const textOrMissing = (value: JsonValue | undefined): boolean => value === undefined || typeof value === "string";
const list = (value: JsonValue | undefined): readonly JsonValue[] | null =>
  value === undefined ? [] : Array.isArray(value) ? value : null;

/**
 * herdr-app's own reading rules (`src/mirror.rs`): missing fields default, a wrong one makes the whole document unreadable.
 * A `name` or `folder` that is not text is the one exception (#5378): it is a label, never content, and one such value
 * stored by a bad call must not hide every space of the machine. It reads as missing, and stays as stored until a rename
 * replaces it. A non-text `id`, `tabs` that is not a list, a non-object entry and an unreadable node stay unreadable.
 */
export function readDocument(value: JsonValue): ReadDocument {
  if (value === null) return { kind: "empty" };
  if (!isJsonObject(value)) return unreadable("the document is not an object");
  const spaces = list(value["spaces"]);
  if (spaces === null) return unreadable("spaces is not a list");
  for (const space of spaces) {
    if (!isJsonObject(space)) return unreadable("a space is not an object");
    if (!textOrMissing(space["id"])) return unreadable("a space field is not text");
    const tabs = list(space["tabs"]);
    if (tabs === null) return unreadable("a space's tabs is not a list");
    for (const tab of tabs) {
      if (!isJsonObject(tab)) return unreadable("a tab is not an object");
      if (!textOrMissing(tab["id"])) return unreadable("a tab field is not text");
      const problem = tab["root"] === undefined ? null : problemIn(tab["root"]);
      if (problem !== null) return unreadable(problem);
    }
  }
  return { kind: "ok", doc: value };
}

const text = (value: JsonValue | undefined): string => (typeof value === "string" ? value : "");
const EMPTY_ROOT: Node = { children: [], id: "", type: "row" };

function tabsIn(space: JsonObject): readonly JsonObject[] {
  const tabs = space["tabs"];
  return Array.isArray(tabs) ? tabs.filter(isJsonObject) : [];
}

/** The document's spaces as stored, unknown entries included: an edit carries every one it cannot read along untouched (#5378). */
function rawSpaces(doc: JsonObject): readonly JsonValue[] {
  const spaces = doc["spaces"];
  return Array.isArray(spaces) ? spaces : [];
}

/** A space's tabs as stored; null when it stores something that is not a list, which no edit may overwrite. */
function storedTabs(space: JsonObject): readonly JsonValue[] | null {
  const tabs = space["tabs"];
  if (tabs === undefined) return [];
  return Array.isArray(tabs) ? tabs : null;
}

/** `raw` with the new tab written at its place in the shown order; entries that are not objects keep their order. */
function writeAddedTab(raw: readonly JsonValue[], placed: readonly JsonObject[], added: JsonObject): JsonValue[] {
  const originals = raw.filter(isJsonObject);
  if (originals.length === placed.length - 1 && raw.length === originals.length) return [...placed];
  const ordered = placed.filter((each) => each !== added);
  const slot = placed.indexOf(added);
  const out: JsonValue[] = [];
  let next = 0;
  let wrote = false;
  for (const entry of raw) {
    if (!isJsonObject(entry)) {
      out.push(entry);
      continue;
    }
    if (!wrote && next === slot) {
      out.push(added);
      wrote = true;
    }
    out.push(ordered[next] ?? entry);
    next += 1;
  }
  if (!wrote) out.push(added);
  return out;
}

/** `raw` with its tab objects laid out in `ordered` order, in the slots the tab objects occupied before. */
function reorderTabs(raw: readonly JsonValue[], ordered: readonly JsonObject[]): JsonValue[] {
  let next = 0;
  return raw.map((entry) => (isJsonObject(entry) ? (ordered[next++] ?? entry) : entry));
}

/** `raw` with its space objects laid out in `ordered` order, in the slots the space objects occupied before. */
const reorderSpaces = reorderTabs;

const NO_PINS: ReadonlySet<string> = new Set();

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

interface RawTab {
  readonly space: RawSpace;
  /** Its index in its space's stored `tabs` list, unknown entries included. */
  readonly rawAt: number;
  readonly tab: JsonObject;
}

function rawSpaceEntries(doc: JsonObject): readonly RawSpace[] {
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

function locateSpace(doc: JsonObject, spaceId: string, spot?: EntrySpot): RawSpace | null {
  const matches = rawSpaceEntries(doc).filter((each) => text(each.space["id"]) === spaceId);
  return pickMatch(matches, (each) => each.space, spot);
}

function locateTab(doc: JsonObject, tabId: string, spot?: EntrySpot): RawTab | null {
  const matches = rawTabEntries(doc).filter((each) => text(each.tab["id"]) === tabId);
  return pickMatch(matches, (each) => each.tab, spot);
}

/**
 * The document with one tab's tree replaced by `edit`, or null when the tab is gone, cannot be told apart without `spot`,
 * or the edit does not apply. Only the objects on the way down to that tab are new: every other space, tab and node is
 * the object that was read.
 */
export function editTab(
  doc: JsonObject,
  tabId: string,
  edit: (root: Node) => Node | null,
  spot?: EntrySpot,
): JsonObject | null {
  const found = locateTab(doc, tabId, spot);
  if (found === null) return null;
  const stored = storedTabs(found.space.space);
  if (stored === null) return null;
  const root = edit(isJsonObject(found.tab["root"]) ? found.tab["root"] : EMPTY_ROOT);
  if (root === null) return null;
  const tabs = stored.with(found.rawAt, { ...found.tab, root });
  return { ...doc, spaces: rawSpaces(doc).with(found.space.rawAt, { ...found.space.space, tabs }) };
}

/**
 * The document with a tab added to a space, or as the first tab of a new space when `space` names none in it. The tab
 * goes right after the tab `after` names, as herdr-app's `add_tab` puts it after the space's selected one, else last.
 */
export function addTab(
  doc: JsonObject | null,
  space: NewSpace,
  tab: JsonObject,
  after?: string,
  pins: ReadonlySet<string> = NO_PINS,
): JsonObject | null {
  const spaces = doc === null ? [] : rawSpaces(doc);
  const at = spaces.findIndex((each) => isJsonObject(each) && text(each["id"]) === space.id);
  const existing = spaces[at];
  if (!isJsonObject(existing)) {
    return {
      ...doc,
      spaces: [...spaces, { folder: space.folder, id: space.id, name: space.name ?? "", tabs: [tab] }],
    };
  }
  const stored = storedTabs(existing);
  if (stored === null) return null;
  const tabs = pinnedFirst(tabsIn(existing), pins);
  const before = after === undefined ? -1 : tabs.findIndex((each) => text(each["id"]) === after);
  // A new tab opened from a pinned one lands after the last pinned tab, never between pinned tabs (#1561).
  const pinnedEnd = tabs.filter((each) => pins.has(text(each["id"]))).length;
  const slot = before === -1 ? tabs.length : Math.max(before + 1, pinnedEnd);
  const placed = tabs.toSpliced(slot, 0, tab);
  const nextTabs = writeAddedTab(stored, placed, tab);
  return { ...doc, spaces: spaces.with(at, { ...existing, tabs: nextTabs }) };
}

export interface NewSpace {
  readonly id: string;
  readonly folder: string;
  /** A new space's name; empty names it after where its first terminal is. */
  readonly name?: string;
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

/**
 * The document with space `spaceId` named `name`, as herdr-app's rename sets the space's `name`; null when the space is
 * gone, cannot be told apart without `spot`, or already has that name, so nothing is written. Every other space and
 * the space's own fields stay as read.
 */
export function renameSpace(doc: JsonObject, spaceId: string, name: string, spot?: EntrySpot): JsonObject | null {
  const found = locateSpace(doc, spaceId, spot);
  if (found === null || text(found.space["name"]) === name) return null;
  return { ...doc, spaces: rawSpaces(doc).with(found.rawAt, { ...found.space, name }) };
}

/**
 * The document with tab `tabId` named `name`, as herdr-app's `tab.rename` sets the tab's `name` ("": unnamed again); null
 * when the tab is gone, cannot be told apart without `spot`, or already has that name, so nothing is written. Every other
 * tab and the tab's own fields stay.
 */
export function renameTab(doc: JsonObject, tabId: string, name: string, spot?: EntrySpot): JsonObject | null {
  const found = locateTab(doc, tabId, spot);
  if (found === null || text(found.tab["name"]) === name) return null;
  const stored = storedTabs(found.space.space);
  if (stored === null) return null;
  const tabs = stored.with(found.rawAt, { ...found.tab, name });
  return { ...doc, spaces: rawSpaces(doc).with(found.space.rawAt, { ...found.space.space, tabs }) };
}

/**
 * The document with space `spaceId` moved to index `to` among the document's spaces (clamped), the others keeping their
 * order, as herdr-app's `space.move` moves a space inside its machine; null when the space is gone, cannot be told
 * apart without `spot`, or already there, so nothing is written. Every other field of the document and of the spaces
 * stays as read.
 */
export function moveSpace(doc: JsonObject, spaceId: string, to: number, spot?: EntrySpot): JsonObject | null {
  const found = locateSpace(doc, spaceId, spot);
  if (found === null) return null;
  const objects = rawSpaceEntries(doc).map((each) => each.space);
  const target = Math.max(0, Math.min(objects.length - 1, to));
  if (target === found.objectAt) return null;
  const placed = objects.toSpliced(found.objectAt, 1).toSpliced(target, 0, found.space);
  return { ...doc, spaces: reorderSpaces(rawSpaces(doc), placed) };
}

/**
 * The document with a tab moved to index `to` among its own space's tabs (clamped, and kept on its side of the pinned
 * tabs, #1561), the others keeping their order; null when the tab is gone, cannot be told apart without `spot`, or
 * already there, so nothing is written.
 */
export function moveTab(
  doc: JsonObject,
  tabId: string,
  to: number,
  pins: ReadonlySet<string> = NO_PINS,
  spot?: EntrySpot,
): JsonObject | null {
  const found = locateTab(doc, tabId, spot);
  if (found === null) return null;
  const stored = storedTabs(found.space.space);
  if (stored === null) return null;
  // In the order the strip shows, pinned first, which the move writes back (#1916).
  const tabs = pinnedFirst(tabsIn(found.space.space), pins);
  const from = tabs.findIndex((tab) => tab === found.tab);
  const moving = tabs[from];
  if (from < 0 || moving === undefined) return null;
  const [first, last] = moveBounds(tabs, moving, pins);
  const target = Math.max(first, Math.min(last, to));
  if (target === from) return null;
  const placed = tabs.toSpliced(from, 1).toSpliced(target, 0, moving);
  return {
    ...doc,
    spaces: rawSpaces(doc).with(found.space.rawAt, {
      ...found.space.space,
      tabs: reorderTabs(stored, placed),
    }),
  };
}

/** Which entries `moveTabToSpace` picked when an id is shared (#5388). */
export interface MovePicks {
  readonly tab?: EntrySpot | undefined;
  readonly space?: EntrySpot | undefined;
}

/**
 * The document with tab `tabId` moved out of its space to the end of space `spaceId` of the same document (a pinned tab
 * to the end of that space's pinned tabs, #1561), as a tab dropped on another space of its machine; the space it left
 * goes when it has no tab left, as removeTab does. Null when either is gone, cannot be told apart without its pick, or
 * the tab is already in that space.
 */
export function moveTabToSpace(
  doc: JsonObject,
  tabId: string,
  spaceId: string,
  pins: ReadonlySet<string> = NO_PINS,
  picks: MovePicks = {},
): JsonObject | null {
  const found = locateTab(doc, tabId, picks.tab);
  const target = locateSpace(doc, spaceId, picks.space);
  if (found === null || target === null || found.space.rawAt === target.rawAt) return null;
  const storedFrom = storedTabs(found.space.space);
  const storedTo = storedTabs(target.space);
  if (storedFrom === null || storedTo === null) return null;
  const moving = found.tab;
  const there = pinnedFirst(tabsIn(target.space), pins);
  const slot = pins.has(text(moving["id"])) ? there.filter((tab) => pins.has(text(tab["id"]))).length : there.length;
  const placed = there.toSpliced(slot, 0, moving);
  const nextTo = writeAddedTab(storedTo, placed, moving);
  const left = storedFrom.filter((entry) => entry !== moving);
  const next = rawSpaces(doc).flatMap((space, index) => {
    if (index === target.rawAt) return [{ ...target.space, tabs: nextTo }];
    if (index !== found.space.rawAt) return [space];
    return left.length === 0 ? [] : [{ ...found.space.space, tabs: left }];
  });
  return { ...doc, spaces: next };
}

/**
 * The document without the one tab `spot` names (else the only tab with `tabId`); a space left with no tab goes too, as
 * herdr-app's `remove_tab` does. Null when the tab is gone or cannot be told apart, so nothing is closed (#5388).
 */
export function removeTab(doc: JsonObject, tabId: string, spot?: EntrySpot): JsonObject | null {
  const found = locateTab(doc, tabId, spot);
  if (found === null) return null;
  const stored = storedTabs(found.space.space);
  if (stored === null) return null;
  const tabs = stored.filter((entry) => entry !== found.tab);
  const spaces = rawSpaces(doc);
  const next =
    tabs.length === 0
      ? spaces.filter((_, index) => index !== found.space.rawAt)
      : spaces.with(found.space.rawAt, { ...found.space.space, tabs });
  return { ...doc, spaces: next };
}

/** One tab picked for a close set: its id and, when ids are shared, which entry it is (#5388). */
export interface TabPick {
  readonly id: string;
  readonly spot?: EntrySpot | undefined;
}

/**
 * The document without every tab in `picks`, all checked against the document being written before anything is removed:
 * null when any tab is gone or can no longer be told apart, so a set closes all or nothing (#5388).
 */
export function removeTabs(doc: JsonObject, picks: readonly TabPick[]): JsonObject | null {
  if (picks.length === 0) return null;
  const picked: RawTab[] = [];
  for (const pick of picks) {
    const found = locateTab(doc, pick.id, pick.spot);
    if (found === null) return null;
    if (!picked.some((each) => each.tab === found.tab)) picked.push(found);
  }
  const removed = new Set<JsonObject>(picked.map((each) => each.tab));
  const spaces: JsonValue[] = [];
  for (const entry of rawSpaces(doc)) {
    if (!isJsonObject(entry)) {
      spaces.push(entry);
      continue;
    }
    const stored = storedTabs(entry);
    if (stored === null) {
      spaces.push(entry);
      continue;
    }
    const tabs: JsonValue[] = stored.filter((tab) => !(isJsonObject(tab) && removed.has(tab)));
    if (tabs.length === stored.length) spaces.push(entry);
    else if (tabs.length > 0) spaces.push({ ...entry, tabs });
  }
  return { ...doc, spaces };
}

/**
 * The document without the one space `spot` names (else the only space with `spaceId`) and its tabs, as herdr-app's
 * `remove_space` takes a whole space away; null when it is gone or cannot be told apart, so nothing is closed (#5388).
 * Every other space is the object that was read.
 */
export function removeSpace(doc: JsonObject, spaceId: string, spot?: EntrySpot): JsonObject | null {
  const found = locateSpace(doc, spaceId, spot);
  if (found === null) return null;
  return { ...doc, spaces: rawSpaces(doc).filter((_, index) => index !== found.rawAt) };
}
