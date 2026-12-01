import type { HcConnection } from "@doriface/client";
import { markAt } from "@doriface/protocol";
import { LOCAL_MACHINE } from "@doriface/protocol/panels";
import { EmptyState } from "@doriface/ui";
import { FolderX, Unplug } from "lucide-react";
import { useEffect } from "react";
import { useConnection } from "../connection/store.ts";
import type { InspectorContext, InspectorTabSpec } from "../inspector/inspector-registry.ts";
import { fileName, VIEWER_MODS, viewerKind } from "../viewer/viewer-kind.ts";
import { FileTreeView } from "./file-tree-view.tsx";
import { FilesFilterField, useFilesFilter } from "./files-filter.tsx";
import { answerTreeFocus } from "./tree-focus.ts";
import { useFileTree } from "./use-file-tree.ts";

const under = (folder: string, path: string): string => `${folder.replace(/\/+$/, "")}/${path}`;

interface FilesTabProps {
  readonly context: InspectorContext;
  readonly folder: string;
  readonly connection: HcConnection;
}

function FilesTab({ context, folder, connection }: FilesTabProps) {
  const on = context.machine === LOCAL_MACHINE ? null : context.machine;
  const saved = context.state.files?.folder === folder ? context.state.files : undefined;
  const tree = useFileTree(connection, folder, on, saved?.expanded ?? []);
  const live = connection.hello.methods.includes("file.watch");
  const { refresh } = tree;
  useEffect(() => {
    if (live) return;
    addEventListener("focus", refresh);
    return () => removeEventListener("focus", refresh);
  }, [live, refresh]);
  const save = (next: { readonly expanded?: readonly string[]; readonly selected?: readonly string[] }) =>
    void context.setState({ files: { ...saved, folder, ...(on === null ? {} : { on }), ...next } });
  const filter = useFilesFilter(saved?.filter, (query) => {
    const { filter: _, ...rest } = saved ?? { folder };
    void context.setState({
      files: { ...rest, folder, ...(on === null ? {} : { on }), ...(query === "" ? {} : { filter: query }) },
    });
  });
  const open = (path: string) => {
    const full = under(folder, path);
    save({ selected: [path] });
    const git = tree.marks === null ? undefined : markAt(tree.marks, tree.base === "" ? path : `${tree.base}/${path}`);
    const props = { path: full, root: folder, ...(on === null ? {} : { on }), ...(git === undefined ? {} : { git }) };
    void context.openPanel(VIEWER_MODS[viewerKind(full)], fileName(full), props, { beside: true });
  };
  const toggle = (path: string) => {
    tree.toggle(path);
    const expanded = new Set(saved?.expanded ?? []);
    if (!expanded.delete(path)) expanded.add(path);
    save({ expanded: [...expanded] });
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <FilesFilterField value={filter.typed} onChange={filter.change} />
      <FileTreeView
        tree={{ ...tree, toggle }}
        rootName={fileName(folder)}
        selected={saved?.selected?.[0] ?? null}
        onOpen={open}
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

/** The tab reads through the live connection, or the last one while it redials; with none it says so, never empty. */
function FilesTabBody({ context }: { readonly context: InspectorContext }) {
  const state = useConnection();
  const connection = state.phase === "open" ? state.connection : state.phase === "connecting" ? state.stale : null;
  const folder = context.folder ?? context.state.files?.folder ?? null;
  const noTree = connection === null || folder === null;
  // With no tree to take it, Open file's ask for the keyboard ends here rather than waiting for a later tree (#3201).
  useEffect(() => {
    if (noTree) answerTreeFocus();
  }, [noTree]);
  if (connection === null) {
    return (
      <EmptyState
        icon={<Unplug aria-hidden />}
        title="Not connected"
        description="Files lists this space's folder once Doriterm reaches its machine."
      />
    );
  }
  if (folder === null) {
    return (
      <EmptyState
        icon={<FolderX aria-hidden />}
        title="Folder not known yet"
        description="Files shows the folder of the focused terminal once its machine reports it."
      />
    );
  }
  return <FilesTab key={`${context.machine}:${folder}`} context={context} folder={folder} connection={connection} />;
}

/** The inspector's Files tab (design, screen 1), registered by the shell that draws the column. */
export const FILES_TAB: InspectorTabSpec = {
  id: "files",
  label: "Files",
  render: (context) => <FilesTabBody context={context} />,
};
