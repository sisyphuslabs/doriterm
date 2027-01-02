import { isJsonObject, type JsonObject, type JsonValue } from "../json.ts";
import { rawSpaces, storedTabs } from "./document.ts";
import { type EntrySpot, type RawTab, locateSpace, locateTab } from "./document-entries.ts";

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
