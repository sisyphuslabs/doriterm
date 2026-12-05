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
 * With a filter, the paths a filtered tree shows: every entry read so far whose name holds the query (ignoring case),
 * and each folder on the way to one. Only folders already read are searched; null without a filter.
 */
function filterHits(state: TreeState, filter: string): ReadonlySet<string> | null {
  const query = filter.trim().toLowerCase();
  if (query === "") return null;
  const hits = new Set<string>();
  const search = (folder: string): boolean => {
    const read = state.folders.get(folder);
    if (read?.phase !== "read") return false;
    let found = false;
    for (const entry of read.entries.filter(visible)) {
      const path = child(folder, entry.name);
      const below = entry.kind === "dir" && search(path);
      if (below || entry.name.toLowerCase().includes(query)) {
        hits.add(path);
        found = true;
      }
    }
    return found;
  };
  search("");
  return hits;
}

/**
 * The rows the tree draws, in order: each open folder's entries under it, a reading or failed row where a folder has no
 * entries yet, and a notice where a folder or the whole tree was cut. The tree stops at `TREE_LIMIT` entries. With a
 * `filter`, only the entries it matches and the folders above them are drawn, those folders open.
 */
export function treeRows(
  state: TreeState,
  filter = "",
): { readonly rows: readonly TreeRow[]; readonly limited: boolean } {
  const hits = filterHits(state, filter);
  const rows: TreeRow[] = [];
  let shown = 0;
  let limited = false;
  const walk = (folder: string, depth: number): void => {
    const read = state.folders.get(folder) ?? { phase: "reading" };
    if (read.phase !== "read") {
      if (hits === null) rows.push({ kind: "status", path: folder, depth, read });
      return;
    }
    for (const entry of read.entries.filter(visible)) {
      const path = child(folder, entry.name);
      if (hits !== null && !hits.has(path)) continue;
      if (shown >= TREE_LIMIT) {
        limited = true;
        return;
      }
      shown += 1;
      const open =
        entry.kind === "dir" && (hits === null ? state.open.has(path) : state.folders.get(path)?.phase === "read");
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

/**
 * The tree after `expanded` went from `before` to `after` (another device or an agent changed it): folders added are
 * opened, folders removed are closed, and nothing else moves; null when the tree already shows the change. `unread`
 * are the opened folders still to be read.
 */
export function followExpanded(
  state: TreeState,
  before: readonly string[],
  after: readonly string[],
): { readonly state: TreeState; readonly unread: readonly string[] } | null {
  const was = new Set(before);
  const now = new Set(after);
  const opened = after.filter((path) => !was.has(path) && !state.open.has(path));
  const closed = before.filter((path) => !now.has(path) && state.open.has(path));
  if (opened.length === 0 && closed.length === 0) return null;
  return {
    state: [...opened, ...closed].reduce(toggled, state),
    unread: opened.filter((path) => !state.folders.has(path)),
  };
}
