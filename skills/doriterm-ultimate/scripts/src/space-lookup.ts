// A space by name in a window snapshot: the one that must exist, or the one a change lands in,
// planned as a new space when there is none.
import { spaceNamed, type Snapshot } from "./commit.ts";
import { idOf, spaceFor, type SpaceView } from "./doc.ts";
import type { Op } from "./ops.ts";
import { missing } from "./targets.ts";

export const needSpace = (snap: Snapshot, name: string, instead = ""): SpaceView => {
  const space = spaceNamed(snap, name);
  if (space === undefined) {
    const names = snap.spaces.map((each) => `'${each.name}'`).join(", ");
    throw missing(`no space named '${name}'`, `spaces here: ${names || "none"}${instead}`);
  }
  return space;
};

export const destination = (
  snap: Snapshot,
  name: string,
  folder?: string,
): { readonly id: string; readonly ops: readonly Op[] } => {
  const existing = spaceNamed(snap, name);
  if (existing !== undefined) return { id: existing.id, ops: [] };
  const space = spaceFor(name, folder);
  return { id: idOf(space), ops: [{ kind: "space.add", space }] };
};
