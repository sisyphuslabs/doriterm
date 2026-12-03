import type { HcConnection } from "@doriface/client";
import { markAt } from "@doriface/protocol";
import type { FilesState } from "@doriface/protocol/panels";
import { useEffect } from "react";
import type { Panels } from "../workspace/use-panels.ts";
import { fileName, VIEWER_MODS, viewerKind } from "../viewer/viewer-kind.ts";
import { useSystemOpen } from "../viewer/use-system-open.ts";
import { FileTreeView } from "./file-tree-view.tsx";
import { FilesFilterField, useFilesFilter } from "./files-filter.tsx";
import { useFileTree } from "./use-file-tree.ts";

const under = (folder: string, path: string): string => `${folder.replace(/\/+$/, "")}/${path}`;

export interface FilesViewProps {
  readonly connection: HcConnection;
  readonly folder: string;
  /** The folder's machine, null for the connection's own. */
  readonly on: string | null;
  /** What this Files saved for `folder`: open folders, the selected file, the filter. */
  readonly saved: FilesState | undefined;
  /** Writes this Files' whole state; the host keeps it where it lives (the inspector's state, or the pane's props). */
  readonly save: (next: FilesState) => void;
  readonly openPanel: Panels["openPanel"];
}

/** One folder's Files: its filter, its tree and its live updates, drawn by the inspector's tab and the Files pane alike. */
export function FilesView({ connection, folder, on, saved, save, openPanel }: FilesViewProps) {
  const tree = useFileTree(connection, folder, on, saved?.expanded ?? []);
  const system = useSystemOpen(connection, on);
  const live = connection.hello.methods.includes("file.watch");
  const { refresh } = tree;
  useEffect(() => {
    if (live) return;
    addEventListener("focus", refresh);
    return () => removeEventListener("focus", refresh);
  }, [live, refresh]);
  const place = { folder, ...(on === null ? {} : { on }) };
  const write = (next: { readonly expanded?: readonly string[]; readonly selected?: readonly string[] }) =>
    save({ ...saved, ...place, ...next });
  const filter = useFilesFilter(saved?.filter, (query) => {
    const before: FilesState = saved ?? place;
    const { filter: _, ...rest } = before;
    save({ ...rest, ...place, ...(query === "" ? {} : { filter: query }) });
  });
  const open = (path: string) => {
    const full = under(folder, path);
    write({ selected: [path] });
    const git = tree.marks === null ? undefined : markAt(tree.marks, tree.base === "" ? path : `${tree.base}/${path}`);
    const props = { path: full, root: folder, ...(on === null ? {} : { on }), ...(git === undefined ? {} : { git }) };
    void openPanel(VIEWER_MODS[viewerKind(full)], fileName(full), props, { beside: true });
  };
  const toggle = (path: string) => {
    tree.toggle(path);
    const expanded = new Set(saved?.expanded ?? []);
    if (!expanded.delete(path)) expanded.add(path);
    write({ expanded: [...expanded] });
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <FilesFilterField value={filter.typed} onChange={filter.change} />
      <FileTreeView
        tree={{ ...tree, toggle }}
        rootName={fileName(folder)}
        selected={saved?.selected?.[0] ?? null}
        onOpen={open}
        onSystemOpen={
          system === null ? undefined : { mac: system.mac, open: (path) => system.open(under(folder, path), "open") }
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
    </div>
  );
}
