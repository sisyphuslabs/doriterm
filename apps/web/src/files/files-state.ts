import type { JsonObject } from "@doriface/protocol";
import { LOCAL_MACHINE, type ChangeStatus, type FilesState } from "@doriface/protocol/panels";
import { normalizeFolder, underFolder } from "./files-path.ts";

/** Map key in `FilesState.places`: `""` is this connection's local machine, a name is an added machine. */
export const placeKey = (on: string | null | undefined): string => on ?? "";

const targetOf = (on: string | null): { readonly on?: string } => (on === null ? {} : { on });

const sameList = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean => {
  const left = a ?? [];
  const right = b ?? [];
  return left.length === right.length && left.every((item, index) => item === right[index]);
};

const samePlaces = (
  a: Readonly<Record<string, string>> | undefined,
  b: Readonly<Record<string, string>> | undefined,
): boolean => {
  const left = a === undefined ? [] : Object.entries(a);
  const right = b === undefined ? [] : Object.entries(b);
  if (left.length !== right.length) return false;
  return left.every(([key, value]) => b?.[key] === value);
};

/**
 * Semantic equality for `FilesState` across pane-props normalization: empty arrays, `filter: ""`, and `on: ""` are
 * treated as absent, matching `readFilesState` + `pane-kinds` prop merging.
 */
export function sameFilesState(a: FilesState, b: FilesState): boolean {
  return (
    a.folder === b.folder &&
    (a.on ?? "") === (b.on ?? "") &&
    (a.filter ?? "") === (b.filter ?? "") &&
    sameList(a.expanded, b.expanded) &&
    sameList(a.selected, b.selected) &&
    samePlaces(a.places, b.places)
  );
}

/** Switches to `nextOn` (null: local): remembers the old machine's folder, restores `places[next]` or `"~"`, resets tree state. */
export function switchMachineState(current: FilesState, nextOn: string | null): FilesState {
  const oldKey = placeKey(current.on);
  const nextKey = placeKey(nextOn);
  const remembered: Record<string, string> = {
    ...current.places,
    [oldKey]: current.folder,
  };
  const nextFolder = Object.hasOwn(remembered, nextKey) ? (remembered[nextKey] ?? "~") : "~";
  return {
    ...targetOf(nextOn),
    folder: nextFolder,
    places: { ...remembered, [nextKey]: nextFolder },
  };
}

/** Navigates to `nextFolder` on the current machine: updates `places`, resets expanded/filter, optionally selects a child (Alt+ArrowUp). */
export function navigateFolderState(current: FilesState, nextFolder: string, selected?: readonly string[]): FilesState {
  const clean = normalizeFolder(nextFolder);
  const on = current.on ?? null;
  const places: Record<string, string> = {
    ...current.places,
    [placeKey(on)]: clean,
  };
  return {
    ...targetOf(on),
    folder: clean,
    places,
    ...(selected !== undefined && selected.length > 0 ? { selected } : {}),
  };
}

/** Updates `expanded` and/or `selected` on the current root, preserving `places` and `filter`. */
export function updateTreeState(
  current: FilesState,
  patch: { readonly expanded?: readonly string[]; readonly selected?: readonly string[] },
): FilesState {
  return {
    ...current,
    ...patch,
  };
}

/** Updates `filter` on the current root, preserving `places`, `expanded`, and `selected`; omits `filter` when empty. */
export function updateFilterState(current: FilesState, query: string): FilesState {
  const { filter: _, ...rest } = current;
  return query === "" ? rest : { ...rest, filter: query };
}

/**
 * Props for opening a file viewer beside Files (#3421): always writes explicit `on: ""` when local is intended so a
 * remote layout document context never retargets a local file open.
 */
export function viewerOpenProps(folder: string, path: string, on: string | null, git?: ChangeStatus): JsonObject {
  const full = underFolder(folder, path);
  return {
    path: full,
    root: folder,
    on: on ?? "",
    ...(git === undefined ? {} : { git }),
  };
}

export interface ResolvedInspectorFiles {
  readonly folder: string | null;
  readonly on: string | null;
  readonly saved: FilesState | undefined;
}

/**
 * Picks what the inspector's Files tab shows: once the user has explicitly navigated or switched machines (saved
 * carries `places` or a different `on` than the space's machine), saved wins over the focused terminal; before then,
 * the focused terminal's folder and machine drive the initial view.
 */
export function resolveInspectorFiles(
  contextFolder: string | null,
  contextMachine: string,
  saved: FilesState | undefined,
): ResolvedInspectorFiles {
  const defaultOn = contextMachine === LOCAL_MACHINE ? null : contextMachine;
  if (saved !== undefined && (saved.places !== undefined || (saved.on ?? null) !== defaultOn)) {
    return { folder: saved.folder, on: saved.on ?? null, saved };
  }
  const folder = contextFolder ?? saved?.folder ?? null;
  const matched =
    saved !== undefined && saved.folder === folder && (saved.on ?? null) === defaultOn ? saved : undefined;
  return { folder, on: defaultOn, saved: matched };
}
