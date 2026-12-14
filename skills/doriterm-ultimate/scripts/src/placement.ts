// Where a space or a tab goes. A place names a neighbour (`before`, `after`) or an index (`at`);
// none of them means the end. Positions are worked out here as ops, so the journal can replay and
// invert them like any other change.
import type { Snapshot } from "./commit.ts";
import { DoritermError } from "./errors.ts";
import type { Op } from "./ops.ts";
import { locate } from "./targets.ts";

/** One of `before`, `after` (a neighbour's name) or `at` (an index from 0); none means the end. */
export type Place = {
  readonly before?: string | undefined;
  readonly after?: string | undefined;
  readonly at?: number | undefined;
};

const usage = (what: string, hint: string): DoritermError => new DoritermError("usage", what, hint);

/** Whether `place` names a place, after checking it names at most one. */
export const placed = (place: Place): boolean => {
  const given = [place.before, place.after, place.at].filter((each) => each !== undefined);
  if (given.length > 1) throw usage("give one of before, after or at", "they all say where");
  if (place.at !== undefined && !(Number.isInteger(place.at) && place.at >= 0)) {
    throw usage(`at must be an index from 0, not ${place.at}`, "pass a whole number: 0 is first");
  }
  return given.length === 1;
};

/** The index in `rest` (the list without what moves) where the moved entries start. */
const slotIn = (
  rest: readonly string[],
  place: Place,
  anchor: (name: string) => string,
  what: string,
): number => {
  if (place.at !== undefined) return Math.min(place.at, rest.length);
  const name = place.before ?? place.after;
  if (name === undefined) return rest.length;
  const index = rest.indexOf(anchor(name));
  if (index < 0) {
    throw usage(`${what} '${name}' is one of the entries being moved`, "anchor on another one");
  }
  return place.before === undefined ? index + 1 : index;
};

export const spaceSlot = (snap: Snapshot, place: Place, anchor: (name: string) => string) =>
  slotIn(
    snap.spaces.map((space) => space.id),
    place,
    anchor,
    "space",
  );

export const spaceMove = (
  snap: Snapshot,
  id: string,
  place: Place,
  anchor: (name: string) => string,
): readonly Op[] => {
  const ids = snap.spaces.map((space) => space.id);
  const at = slotIn(
    ids.filter((each) => each !== id),
    place,
    anchor,
    "space",
  );
  return ids.indexOf(id) === at ? [] : [{ kind: "space.move", space: id, at }];
};

export const tabSlot = (
  snap: Snapshot,
  into: string,
  place: Place,
  anchor: (name: string) => string,
): number =>
  slotIn(
    snap.spaces.find((space) => space.id === into)?.tabs.map((tab) => tab.id) ?? [],
    place,
    anchor,
    "tab",
  );

/** Resolves a neighbour tab (id, address or name); it must be in space `into`. */
export const tabIn =
  (snap: Snapshot, into: string) =>
  (name: string): string => {
    const found = locate(snap, name);
    if (found.space.id !== into) {
      throw usage(`tab '${name}' is not in that space`, "anchor on a tab of the space they go to");
    }
    return found.tab.id;
  };

export type Moving = { readonly tab: string; readonly from: string };

/**
 * The tab.move ops that leave `moving` as one block, in the given order, at `place` in space
 * `into` (which may be new and still empty). Each op is replayed on a copy here, so the `at` it
 * carries is the index the op will meet; a step that would leave a tab where it is is dropped.
 */
export const blockMoves = (
  snap: Snapshot,
  moving: readonly Moving[],
  into: string,
  place: Place,
  anchor: (name: string) => string,
): readonly Op[] => {
  const lists = new Map(snap.spaces.map((space) => [space.id, space.tabs.map((tab) => tab.id)]));
  const ids = moving.map((each) => each.tab);
  const rest = (lists.get(into) ?? []).filter((id) => !ids.includes(id));
  const start = slotIn(rest, place, anchor, "tab");
  const ops: Op[] = [];
  let previous = start === 0 ? undefined : rest[start - 1];
  for (const { tab, from } of moving) {
    const source = lists.get(from) ?? [];
    const was = source.indexOf(tab);
    const left = source.filter((id) => id !== tab);
    lists.set(from, left);
    const target = lists.get(into) ?? [];
    const at = previous === undefined ? 0 : target.indexOf(previous) + 1;
    lists.set(into, [...target.slice(0, at), tab, ...target.slice(at)]);
    if (from !== into || was !== at) ops.push({ kind: "tab.move", tab, from, to: into, at });
    previous = tab;
  }
  return ops;
};
