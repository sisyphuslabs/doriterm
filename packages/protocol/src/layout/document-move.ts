import { isJsonObject, type JsonObject, type JsonValue } from "../json.ts";
import { moveBounds, pinnedFirst } from "./pins.ts";
import { text, tabsIn, rawSpaces, storedTabs } from "./document.ts";
import { writeAddedTab } from "./document-tabs.ts";
import { NO_PINS, type EntrySpot, rawSpaceEntries, locateSpace, locateTab } from "./document-entries.ts";

/** `raw` with its tab objects laid out in `ordered` order, in the slots the tab objects occupied before. */
function reorderTabs(raw: readonly JsonValue[], ordered: readonly JsonObject[]): JsonValue[] {
  let next = 0;
  return raw.map((entry) => (isJsonObject(entry) ? (ordered[next++] ?? entry) : entry));
}

/** `raw` with its space objects laid out in `ordered` order, in the slots the space objects occupied before. */
const reorderSpaces = reorderTabs;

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
