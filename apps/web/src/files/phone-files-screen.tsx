import type { HcConnection } from "@doriface/client";
import { EmptyState, IconButton } from "@doriface/ui";
import { ChevronLeft, FolderX } from "lucide-react";
import { PushedScreen } from "../workspace/pushed-screen.tsx";
import { fileName } from "../viewer/viewer-kind.ts";
import { entryTarget, folderPath } from "./phone-files-place.ts";
import { PhoneFiles } from "./phone-files.tsx";
import { useFileTree } from "./use-file-tree.ts";

export interface PhoneFilesScreenProps {
  readonly connection: HcConnection;
  /** The space's folder; empty while no terminal of it has reported one. */
  readonly root: string;
  /** The machine the space is on; null for this one. */
  readonly on: string | null;
  /** The machine's name as shown ("Read-only · <machine>", "<machine> · <path>"). */
  readonly machine: string;
  readonly folder: string;
  readonly arrive: boolean;
  readonly onBack: () => void;
  readonly onFolder: (folder: string) => void;
  readonly onFile: (path: string) => void;
  readonly onSearch: () => void;
}

function FilesOfFolder(props: PhoneFilesScreenProps) {
  const path = folderPath(props.root, props.folder);
  const tree = useFileTree(props.connection, path, props.on);
  return (
    <PhoneFiles
      tree={tree}
      title={fileName(path)}
      where={`${props.machine} · ${path}`}
      recent={null}
      onBack={props.onBack}
      onSearch={props.onSearch}
      onEntry={(entry) => {
        const target = entryTarget(props.folder, entry);
        if ("folder" in target) props.onFolder(target.folder);
        else props.onFile(target.file);
      }}
      onRecent={props.onFile}
    />
  );
}

/** The phone's Files screen of a space (mockup 09), pushed over the space; a folder whose path is unknown says so. */
export function PhoneFilesScreen(props: PhoneFilesScreenProps) {
  return (
    <PushedScreen arrive={props.arrive} onBack={props.onBack} className="bg-canvas">
      {props.root === "" ? (
        <>
          <header className="flex shrink-0 items-center px-2 pt-[max(0.5rem,var(--safe-top))]">
            <IconButton label="Back" size="md" icon={<ChevronLeft />} onClick={props.onBack} />
          </header>
          <EmptyState
            className="my-auto"
            icon={<FolderX aria-hidden />}
            title="Folder not known yet"
            description="Files shows this space's folder once one of its terminals reports where it runs."
          />
        </>
      ) : (
        <FilesOfFolder key={`${props.on ?? ""}:${props.root}:${props.folder}`} {...props} />
      )}
    </PushedScreen>
  );
}
