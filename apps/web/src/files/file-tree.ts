import { type DirEntry, type DirList, TREE_LIMIT } from "@doriface/protocol";

/** One folder of the tree as read: its entries, or why it could not be read. */
export type FolderRead =
  | { readonly phase: "reading" }
  | ({ readonly phase: "read" } & DirList)
  | { readonly phase: "failed"; readonly reason: string };

/** The tree's state: every folder read so far by path relative to the root ("" is the root), and which are open. */
export interface TreeState {
  readonly folders: ReadonlyMap<string, FolderRead>;
  readonly open: ReadonlySet<string>;
}

export const emptyTree = (): TreeState => ({ folders: new Map([["", { phase: "reading" }]]), open: new Set([""]) });

export type TreeRow =
  | {
      readonly kind: "entry";
      readonly path: string;
      readonly depth: number;
      readonly entry: DirEntry;
      readonly open: boolean;
    }
  | { readonly kind: "status"; readonly path: string; readonly depth: number; readonly read: FolderRead }
  | { readonly kind: "limited"; readonly path: string; readonly depth: number };

/** Git's own folder is never part of the work tree a person reads (design review, #3124). */
const visible = (entry: DirEntry): boolean => !(entry.kind === "dir" && entry.name === ".git");

const child = (folder: string, name: string): string => (folder === "" ? name : `${folder}/${name}`);

/**
 * The rows the tree draws, in order: each open folder's entries under it, a reading or failed row where a folder has no
 * entries yet, and a notice where a folder or the whole tree was cut. The tree stops at `TREE_LIMIT` entries.
 */
export function treeRows(state: TreeState): { readonly rows: readonly TreeRow[]; readonly limited: boolean } {
  const rows: TreeRow[] = [];
  let shown = 0;
  let limited = false;
  const walk = (folder: string, depth: number): void => {
    const read = state.folders.get(folder) ?? { phase: "reading" };
    if (read.phase !== "read") {
      rows.push({ kind: "status", path: folder, depth, read });
      return;
    }
    for (const entry of read.entries.filter(visible)) {
      if (shown >= TREE_LIMIT) {
        limited = true;
        return;
      }
      shown += 1;
      const path = child(folder, entry.name);
      const open = entry.kind === "dir" && state.open.has(path);
      rows.push({ kind: "entry", path, depth, entry, open });
      if (open) walk(path, depth + 1);
    }
    if (read.limited) rows.push({ kind: "limited", path: folder, depth });
  };
  walk("", 0);
  return { rows, limited };
}

export const withFolder = (state: TreeState, path: string, read: FolderRead): TreeState => ({
  ...state,
  folders: new Map(state.folders).set(path, read),
});

/** Opens or closes a folder; a folder opened for the first time starts reading. */
export function toggled(state: TreeState, path: string): TreeState {
  const open = new Set(state.open);
  if (open.delete(path)) return { ...state, open };
  open.add(path);
  return state.folders.has(path)
    ? { ...state, open }
    : { open, folders: new Map(state.folders).set(path, { phase: "reading" }) };
}
