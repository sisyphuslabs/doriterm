import type { HcConnection } from "@doriface/client";
import { EmptyState, IconButton } from "@doriface/ui";
import { markAt } from "@doriface/protocol";
import { ChevronLeft, FolderX } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { PushedScreen } from "../workspace/pushed-screen.tsx";
import { fileName } from "../viewer/viewer-kind.ts";
import { MARK_WORDS } from "./file-tree-view.tsx";
import { entryTarget, folderPath, homeShort, recentDetail } from "./phone-files-place.ts";
import { readHome, readModified } from "./read-folder.ts";
import { PhoneFiles } from "./phone-files.tsx";
import { type FileTree, useFileTree } from "./use-file-tree.ts";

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
  /** The file last opened in this space's Files on any device (its inspector state), from the space's folder. */
  readonly recent: string | null;
  /** Under the screen: the bottom bar when Files was opened from its tab (design screen 9). */
  readonly footer?: ReactNode;
  /** Rendered inside the unified Space tab frame rather than wrapping itself in PushedScreen (#3550). */
  readonly embedded?: boolean;
}

function useHome(connection: PhoneFilesScreenProps["connection"], on: string | null): readonly string[] {
  const [home, setHome] = useState<readonly string[]>([]);
  useEffect(() => {
    let current = true;
    readHome(connection, on).then(
      (read) => current && setHome(read),
      () => current && setHome([]),
    );
    return () => {
      current = false;
    };
  }, [connection, on]);
  return home;
}

/** When `path` was last written, read again whenever the folder's git marks move; null until read or when unreadable. */
function useModified(
  connection: HcConnection,
  path: string | null,
  on: string | null,
  marks: FileTree["marks"],
): number | null {
  const [modified, setModified] = useState<number | null>(null);
  useEffect(() => {
    if (path === null) return;
    let current = true;
    readModified(connection, path, on).then(
      (read) => current && setModified(read),
      () => current && setModified(null),
    );
    return () => {
      current = false;
    };
  }, [connection, path, on, marks]);
  return path === null ? null : modified;
}

const ABSOLUTE = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function FilesOfFolder(props: PhoneFilesScreenProps) {
  const path = folderPath(props.root, props.folder);
  const tree = useFileTree(props.connection, path, props.on);
  const home = useHome(props.connection, props.on);
  const recentPath =
    props.recent === null || props.folder !== "/" ? null : `${path.replace(/\/+$/, "")}/${props.recent}`;
  const modified = useModified(props.connection, recentPath, props.on, tree.marks);
  const mark =
    props.recent === null || tree.marks === null || props.folder !== "/"
      ? undefined
      : markAt(tree.marks, tree.base === "" ? props.recent : `${tree.base}/${props.recent}`);
  const recent =
    props.recent === null || props.folder !== "/"
      ? null
      : {
          path: props.recent,
          detail: recentDetail(mark === undefined ? undefined : MARK_WORDS[mark], modified, Date.now()),
          ...(modified === null ? {} : { written: ABSOLUTE.format(modified) }),
        };
  return (
    <PhoneFiles
      tree={tree}
      title={fileName(path)}
      where={`${props.machine} · ${homeShort(path, home)}`}
      recent={recent}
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
  const body =
    props.root === "" ? (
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
    );
  if (props.embedded) {
    return (
      <div className="flex min-h-0 flex-1 flex-col bg-canvas">
        {body}
        {props.footer}
      </div>
    );
  }
  return (
    <PushedScreen arrive={props.arrive} onBack={props.onBack} className="bg-canvas">
      {body}
      {props.footer}
    </PushedScreen>
  );
}
