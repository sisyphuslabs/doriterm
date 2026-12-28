// A space in a window snapshot by its id or its name: the one that must exist, or the one a change
// lands in, planned as a new space when there is none.
import { spaceNamed, type Snapshot } from "./commit.ts";
import { idOf, spaceFor, type SpaceView } from "./doc.ts";
import type { Raw } from "./json.ts";
import type { Op } from "./ops.ts";
import { missing } from "./targets.ts";

/** Names may repeat (every unnamed space shares ""), so an id is looked for first. */
export const spaceOf = (snap: Pick<Snapshot, "spaces">, idOrName: string): SpaceView | undefined =>
  snap.spaces.find((space) => space.id === idOrName) ?? spaceNamed(snap, idOrName);

export const needSpace = (snap: Snapshot, name: string, instead = ""): SpaceView => {
  const space = spaceOf(snap, name);
  if (space === undefined) {
    const names = snap.spaces.map((each) => `'${each.name}'`).join(", ");
    throw missing(`no space named '${name}'`, `spaces here: ${names || "none"}${instead}`);
  }
  return space;
};

/** A new space of that name. An id is refused: that space is gone, or in another machine's window. */
export const newSpace = (snap: Snapshot, name: string, folder?: string): Raw => {
  if (/^spc?[0-9a-f]{32}$/.test(name)) needSpace(snap, name);
  return spaceFor(name, folder);
};

export const destination = (
  snap: Snapshot,
  name: string,
  folder?: string,
): { readonly id: string; readonly ops: readonly Op[] } => {
  const existing = spaceOf(snap, name);
  if (existing !== undefined) return { id: existing.id, ops: [] };
  const space = newSpace(snap, name, folder);
  return { id: idOf(space), ops: [{ kind: "space.add", space }] };
};
