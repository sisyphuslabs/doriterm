import type { HcConnection } from "@doriface/client";
import { markAt } from "@doriface/protocol";
import type { ChangeStatus, ViewerState } from "@doriface/protocol/panels";
import { FileImage, FileText } from "lucide-react";
import { useEffect, useState } from "react";
import { readMarks } from "../files/read-folder.ts";
import { relativeTo } from "../files/use-file-tree.ts";
import { trackFeatureUsed } from "../telemetry/track.ts";
import { PhonePaneFrame } from "../workspace/phone-pane-screen.tsx";
import { ViewerNamesFile } from "./viewer-header.tsx";
import { ViewerModesInMenu } from "./text-controls.tsx";
import type { ViewerPatch } from "./viewer-control.ts";
import { fileName, viewerKind } from "./viewer-kind.ts";
import { ViewerPane } from "./viewer-pane.tsx";

/** The file's change mark, read once for the screen; undefined outside a work tree or while it is read. */
function useMark(connection: HcConnection, root: string, file: string, on: string | null): ChangeStatus | undefined {
  const [mark, setMark] = useState<ChangeStatus | undefined>(undefined);
  useEffect(() => {
    let current = true;
    setMark(undefined);
    readMarks(connection, root, on).then(
      (marks) => {
        if (!current || marks === null) return undefined;
        const base = relativeTo(marks.top, root);
        return setMark(markAt(marks, base === "" ? file : `${base}/${file}`));
      },
      () => current && setMark(undefined),
    );
    return () => {
      current = false;
    };
  }, [connection, root, file, on]);
  return mark;
}

export interface PhoneViewerScreenProps {
  readonly connection: HcConnection;
  /** The space's folder, which the header's path starts from. */
  readonly root: string;
  /** The file from `root` (`src/deploy.ts`). */
  readonly file: string;
  readonly on: string | null;
  /** The Files folder Back returns to, by name. */
  readonly backTo: string;
  readonly arrive: boolean;
  readonly onBack: () => void;
}

/**
 * A file opened from the phone's Files, as a screen of its own pushed over it (contract: phone viewer route). It writes
 * nothing to the layout document: zoom, page and rotation stay on this phone, for as long as the screen is open.
 */
export function PhoneViewerScreen(props: PhoneViewerScreenProps) {
  const { connection, root, file, on } = props;
  // The phone opens a file as a screen of its own rather than a pane, so the viewer counts as used where it shows.
  useEffect(() => trackFeatureUsed("file_viewer"), []);
  const path = `${root.replace(/\/+$/, "")}/${file}`;
  const git = useMark(connection, root, file, on);
  const kind = viewerKind(path);
  const Icon = kind === "image" ? FileImage : FileText;
  const [patch, setPatch] = useState<ViewerPatch>({});
  const state: ViewerState = {
    path,
    root,
    ...(on === null ? {} : { on }),
    ...(git === undefined ? {} : { git }),
    ...patch,
  };
  return (
    <PhonePaneFrame
      kind={kind === "image" ? "image" : "viewer"}
      title={fileName(path)}
      icon={<Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
      backTo={props.backTo}
      arrive={props.arrive}
      onBack={props.onBack}
    >
      <ViewerNamesFile.Provider value={false}>
        <ViewerModesInMenu.Provider value>
          <ViewerPane
            connection={connection}
            kind={kind}
            path={path}
            on={on}
            control={{ state, onChange: (next) => setPatch((before) => ({ ...before, ...next })) }}
          />
        </ViewerModesInMenu.Provider>
      </ViewerNamesFile.Provider>
    </PhonePaneFrame>
  );
}
