import { isJsonObject, type JsonObject, type JsonValue } from "../json.ts";
import { problemIn, type Node } from "./node.ts";
import { moveBounds, pinnedFirst } from "./pins.ts";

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

function spacesOf(doc: JsonObject): readonly JsonObject[] {
  const spaces = doc["spaces"];
  return Array.isArray(spaces) ? spaces.filter(isJsonObject) : [];
}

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

/** The document's tabs; `pins` are the ids the machine's pins document names (`storedPins`). */
export function tabsOf(doc: JsonObject, pins: ReadonlySet<string> = NO_PINS): readonly DocTab[] {
  return spacesOf(doc).flatMap((space) =>
    pinnedFirst(tabsIn(space), pins).map((tab) => ({
      id: text(tab["id"]),
      name: text(tab["name"]),
      space: text(space["id"]),
      root: isJsonObject(tab["root"]) ? tab["root"] : EMPTY_ROOT,
      pinned: pins.has(text(tab["id"])),
    })),
  );
}

/**
 * The document with one tab's tree replaced by `edit`, or null when the tab is gone or the edit does not apply. Only
 * the objects on the way down to that tab are new: every other space, tab and node is the object that was read.
 */
export function editTab(doc: JsonObject, tabId: string, edit: (root: Node) => Node | null): JsonObject | null {
  let edited: JsonObject | null = null;
  const spaces = rawSpaces(doc).map((space) => {
    if (!isJsonObject(space) || edited !== null) return space;
    const tabs = storedTabs(space);
    const index = tabs === null ? -1 : tabs.findIndex((tab) => isJsonObject(tab) && text(tab["id"]) === tabId);
    const tab = tabs === null || index < 0 ? undefined : tabs[index];
    if (tabs === null || index < 0 || !isJsonObject(tab)) return space;
    const root = edit(isJsonObject(tab["root"]) ? tab["root"] : EMPTY_ROOT);
    if (root === null) return space;
    edited = { ...space, tabs: tabs.with(index, { ...tab, root }) };
    return edited;
  });
  return edited === null ? null : { ...doc, spaces };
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
    return { ...doc, spaces: [...spaces, { folder: space.folder, id: space.id, name: space.name ?? "", tabs: [tab] }] };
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
  return spacesOf(doc).map((space) => ({
    id: text(space["id"]),
    name: text(space["name"]),
    folder: text(space["folder"]),
    tabs: tabsIn(space).map((tab) => text(tab["id"])),
  }));
}

/**
 * The document with space `spaceId` named `name`, as herdr-app's rename sets the space's `name`; null when the space is
 * gone or already has that name, so nothing is written. Every other space and the space's own fields stay as read.
 */
export function renameSpace(doc: JsonObject, spaceId: string, name: string): JsonObject | null {
  const spaces = rawSpaces(doc);
  const at = spaces.findIndex((space) => isJsonObject(space) && text(space["id"]) === spaceId);
  const space = spaces[at];
  if (!isJsonObject(space) || text(space["name"]) === name) return null;
  return { ...doc, spaces: spaces.with(at, { ...space, name }) };
}

/**
 * The document with tab `tabId` named `name`, as herdr-app's `tab.rename` sets the tab's `name` ("": unnamed again); null
 * when the tab is gone or already has that name, so nothing is written. Every other tab and the tab's own fields stay.
 */
export function renameTab(doc: JsonObject, tabId: string, name: string): JsonObject | null {
  const spaces = rawSpaces(doc);
  const at = spaces.findIndex((space) => isJsonObject(space) && tabsIn(space).some((tab) => text(tab["id"]) === tabId));
  const space = spaces[at];
  if (!isJsonObject(space)) return null;
  const stored = storedTabs(space);
  if (stored === null) return null;
  const index = stored.findIndex((tab) => isJsonObject(tab) && text(tab["id"]) === tabId);
  const tab = stored[index];
  if (!isJsonObject(tab) || text(tab["name"]) === name) return null;
  return { ...doc, spaces: spaces.with(at, { ...space, tabs: stored.with(index, { ...tab, name }) }) };
}

/**
 * The document with space `spaceId` moved to index `to` among the document's spaces (clamped), the others keeping their
 * order, as herdr-app's `space.move` moves a space inside its machine; null when the space is gone or already there, so
 * nothing is written. Every other field of the document and of the spaces stays as read.
 */
export function moveSpace(doc: JsonObject, spaceId: string, to: number): JsonObject | null {
  const spaces = spacesOf(doc);
  const from = spaces.findIndex((space) => text(space["id"]) === spaceId);
  const target = Math.max(0, Math.min(spaces.length - 1, to));
  const moving = spaces[from];
  if (moving === undefined || target === from) return null;
  const placed = spaces.toSpliced(from, 1).toSpliced(target, 0, moving);
  return { ...doc, spaces: reorderSpaces(rawSpaces(doc), placed) };
}

/**
 * The document with a tab moved to index `to` among its own space's tabs (clamped, and kept on its side of the pinned
 * tabs, #1561), the others keeping their order; null when the tab is gone or already there, so nothing is written.
 */
export function moveTab(
  doc: JsonObject,
  tabId: string,
  to: number,
  pins: ReadonlySet<string> = NO_PINS,
): JsonObject | null {
  const spaces = rawSpaces(doc);
  const at = spaces.findIndex((space) => isJsonObject(space) && tabsIn(space).some((tab) => text(tab["id"]) === tabId));
  const space = spaces[at];
  if (!isJsonObject(space)) return null;
  const stored = storedTabs(space);
  if (stored === null) return null;
  // In the order the strip shows, pinned first, which the move writes back (#1916).
  const tabs = pinnedFirst(tabsIn(space), pins);
  const from = tabs.findIndex((tab) => text(tab["id"]) === tabId);
  const moving = tabs[from];
  if (moving === undefined) return null;
  const [first, last] = moveBounds(tabs, moving, pins);
  const target = Math.max(first, Math.min(last, to));
  if (target === from) return null;
  const placed = tabs.toSpliced(from, 1).toSpliced(target, 0, moving);
  return { ...doc, spaces: spaces.with(at, { ...space, tabs: reorderTabs(stored, placed) }) };
}

/**
 * The document with tab `tabId` moved out of its space to the end of space `spaceId` of the same document (a pinned tab
 * to the end of that space's pinned tabs, #1561), as a tab dropped on another space of its machine; the space it left
 * goes when it has no tab left, as removeTab does. Null when the tab or the space is gone, or the tab is already there.
 */
export function moveTabToSpace(
  doc: JsonObject,
  tabId: string,
  spaceId: string,
  pins: ReadonlySet<string> = NO_PINS,
): JsonObject | null {
  const spaces = rawSpaces(doc);
  const from = spaces.findIndex(
    (space) => isJsonObject(space) && tabsIn(space).some((tab) => text(tab["id"]) === tabId),
  );
  const to = spaces.findIndex((space) => isJsonObject(space) && text(space["id"]) === spaceId);
  const source = spaces[from];
  const target = spaces[to];
  if (!isJsonObject(source) || !isJsonObject(target) || from === to) return null;
  const storedFrom = storedTabs(source);
  const storedTo = storedTabs(target);
  if (storedFrom === null || storedTo === null) return null;
  const moving = tabsIn(source).find((tab) => text(tab["id"]) === tabId);
  if (moving === undefined) return null;
  const there = pinnedFirst(tabsIn(target), pins);
  const slot = pins.has(tabId) ? there.filter((tab) => pins.has(text(tab["id"]))).length : there.length;
  const placed = there.toSpliced(slot, 0, moving);
  const nextTo = writeAddedTab(storedTo, placed, moving);
  const left = storedFrom.filter((entry) => entry !== moving);
  const next = spaces.flatMap((space, index) => {
    if (index === to) return [{ ...target, tabs: nextTo }];
    if (index !== from) return [space];
    return left.length === 0 ? [] : [{ ...source, tabs: left }];
  });
  return { ...doc, spaces: next };
}

/**
 * The document without a tab; a space left with no tab goes too, as herdr-app's `remove_tab` does. Only the first tab
 * with that id goes: another stored with the same id, or with none, stays (#5388).
 */
export function removeTab(doc: JsonObject, tabId: string): JsonObject | null {
  const spaces = rawSpaces(doc);
  const at = spaces.findIndex((space) => isJsonObject(space) && tabsIn(space).some((tab) => text(tab["id"]) === tabId));
  const space = spaces[at];
  if (!isJsonObject(space)) return null;
  const stored = storedTabs(space);
  if (stored === null) return null;
  const closing = tabsIn(space).find((tab) => text(tab["id"]) === tabId);
  const tabs = stored.filter((entry) => entry !== closing);
  const next = tabs.length === 0 ? spaces.filter((_, index) => index !== at) : spaces.with(at, { ...space, tabs });
  return { ...doc, spaces: next };
}

/**
 * The document without space `spaceId` and every tab in it, as herdr-app's `remove_space` takes a whole space away; null
 * when the space is gone already, so nothing is written. Every other space is the object that was read, also one stored
 * with the same id, or with none: only the first space with that id goes (#5388).
 */
export function removeSpace(doc: JsonObject, spaceId: string): JsonObject | null {
  const spaces = rawSpaces(doc);
  const at = spaces.findIndex((space) => isJsonObject(space) && text(space["id"]) === spaceId);
  return at === -1 ? null : { ...doc, spaces: spaces.toSpliced(at, 1) };
}
