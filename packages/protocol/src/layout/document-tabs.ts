import { isJsonObject, type JsonObject, type JsonValue } from "../json.ts";
import type { Node } from "./node.ts";
import { pinnedFirst } from "./pins.ts";
import { text, EMPTY_ROOT, tabsIn, rawSpaces, storedTabs } from "./document.ts";
import { NO_PINS, type EntrySpot, locateSpace, locateTab } from "./document-entries.ts";

/** `raw` with the new tab written at its place in the shown order; entries that are not objects keep their order. */
export function writeAddedTab(
  raw: readonly JsonValue[],
  placed: readonly JsonObject[],
  added: JsonObject,
): JsonValue[] {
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
