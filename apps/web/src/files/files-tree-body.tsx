import type { HcConnection } from "@doriface/client";
import { markAt } from "@doriface/protocol";
import type { FilesState } from "@doriface/protocol/panels";
import { useEffect, useRef, useState } from "react";
import { fileName, VIEWER_MODS, viewerKind } from "../viewer/viewer-kind.ts";
import { useSystemOpen } from "../viewer/use-system-open.ts";
import type { Panels } from "../workspace/use-panels.ts";
import { FileTreeView } from "./file-tree-view.tsx";
import { FilesFilterField, useFilesFilter } from "./files-filter.tsx";
import { expandHome, underFolder } from "./files-path.ts";
import { placeKey, viewerOpenProps } from "./files-state.ts";
import { readHome } from "./read-folder.ts";
import { useFileTree } from "./use-file-tree.ts";

const EMPTY_HOMES: readonly string[] = [];

/** Per-connection home alias cache keyed by machine, guarded against unmount and connection/machine switches. */
export function useMachineHome(connection: HcConnection, on: string | null, reachable: boolean): readonly string[] {
  const cacheRef = useRef<{ connection: HcConnection; map: Map<string, readonly string[]> }>({
    connection,
    map: new Map(),
  });
  if (cacheRef.current.connection !== connection) {
    cacheRef.current = { connection, map: new Map() };
  }
  const key = placeKey(on);
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!reachable || cacheRef.current.map.has(key)) return;
    let alive = true;
    void readHome(connection, on).then(
      (homes) => {
        if (alive && cacheRef.current.connection === connection && homes.length > 0) {
          cacheRef.current.map.set(key, homes);
          setTick((n) => n + 1);
        }
        return undefined;
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [connection, key, on, reachable]);

  return cacheRef.current.map.get(key) ?? EMPTY_HOMES;
}

export interface FilesTreeBodyProps {
  readonly connection: HcConnection;
  readonly state: FilesState;
  readonly homes: readonly string[];
  readonly focusSelected: boolean;
  readonly onUpdateTree: (patch: {
    readonly expanded?: readonly string[];
    readonly selected?: readonly string[];
  }) => void;
  readonly onUpdateFilter: (query: string) => void;
  readonly onNavigateFolder: (relativePath: string) => void;
  readonly openPanel: Panels["openPanel"];
}

/** Keyed per `(on, folder)` root so switching machines or roots resets filter, focus, and tree reads cleanly. */
export function FilesTreeBody({
  connection,
  state,
  homes,
  focusSelected,
  onUpdateTree,
  onUpdateFilter,
  onNavigateFolder,
  openPanel,
}: FilesTreeBodyProps) {
  const on = state.on === undefined || state.on === "" ? null : state.on;
  const folder = state.folder;
  const tree = useFileTree(connection, folder, on, state.expanded ?? [], homes);
  const system = useSystemOpen(connection, on);
  const live = connection.hello.methods.includes("file.watch");
  const { refresh } = tree;
  useEffect(() => {
    if (live) return;
    addEventListener("focus", refresh);
    return () => removeEventListener("focus", refresh);
  }, [live, refresh]);

  const filter = useFilesFilter(state.filter, onUpdateFilter);

  const open = (path: string) => {
    const full = underFolder(folder, path);
    onUpdateTree({ selected: [path] });
    const git = tree.marks === null ? undefined : markAt(tree.marks, tree.base === "" ? path : `${tree.base}/${path}`);
    const props = viewerOpenProps(folder, path, on, git);
    void openPanel(VIEWER_MODS[viewerKind(full)], fileName(full), props, { beside: true });
  };

  const toggle = (path: string) => {
    tree.toggle(path);
    const expanded = new Set<string>(state.expanded ?? []);
    if (!expanded.delete(path)) expanded.add(path);
    onUpdateTree({ expanded: [...expanded] });
  };

  return (
    <>
      <FilesFilterField value={filter.typed} onChange={filter.change} />
      <FileTreeView
        tree={{ ...tree, toggle }}
        rootName={fileName(folder)}
        selected={state.selected?.[0] ?? null}
        focusSelected={focusSelected}
        onOpen={open}
        onNavigateFolder={onNavigateFolder}
        onSystemOpen={
          system === null
            ? undefined
            : { mac: system.mac, open: (path) => system.open(expandHome(underFolder(folder, path), homes), "open") }
        }
        filter={filter.typed}
      />
      {live ? null : (
        <p
          data-slot="files-needs-core"
          className="shrink-0 border-t border-border px-3 py-2 text-xs text-muted-foreground"
        >
          Live updates need a newer core. Files refreshes when this window is focused.
        </p>
      )}
    </>
  );
}
