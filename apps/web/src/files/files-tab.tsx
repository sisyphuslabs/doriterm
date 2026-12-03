import type { HcConnection } from "@doriface/client";
import { LOCAL_MACHINE } from "@doriface/protocol/panels";
import { EmptyState } from "@doriface/ui";
import { FolderX, Unplug } from "lucide-react";
import { useConnection } from "../connection/store.ts";
import type { InspectorContext, InspectorTabSpec } from "../inspector/inspector-registry.ts";
import { FilesView } from "./files-view.tsx";

interface FilesTabProps {
  readonly context: InspectorContext;
  readonly folder: string;
  readonly connection: HcConnection;
}

function FilesTab({ context, folder, connection }: FilesTabProps) {
  const on = context.machine === LOCAL_MACHINE ? null : context.machine;
  const saved = context.state.files?.folder === folder ? context.state.files : undefined;
  return (
    <FilesView
      connection={connection}
      folder={folder}
      on={on}
      saved={saved}
      save={(files) => void context.setState({ files })}
      openPanel={context.openPanel}
    />
  );
}

/** The tab reads through the live connection, or the last one while it redials; with none it says so, never empty. */
function FilesTabBody({ context }: { readonly context: InspectorContext }) {
  const state = useConnection();
  const connection = state.phase === "open" ? state.connection : state.phase === "connecting" ? state.stale : null;
  const folder = context.folder ?? context.state.files?.folder ?? null;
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
