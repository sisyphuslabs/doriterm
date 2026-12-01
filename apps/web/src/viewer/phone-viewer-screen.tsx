import type { HcConnection } from "@doriface/client";
import { markAt } from "@doriface/protocol";
import type { ChangeStatus, ViewerState } from "@doriface/protocol/panels";
import { Button } from "@doriface/ui";
import { ChevronLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { readMarks } from "../files/read-folder.ts";
import { relativeTo } from "../files/use-file-tree.ts";
import { PushedScreen } from "../workspace/pushed-screen.tsx";
import type { ViewerPatch } from "./viewer-control.ts";
import { viewerKind } from "./viewer-kind.ts";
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
  const path = `${root.replace(/\/+$/, "")}/${file}`;
  const git = useMark(connection, root, file, on);
  const [patch, setPatch] = useState<ViewerPatch>({});
  const state: ViewerState = {
    path,
    root,
    ...(on === null ? {} : { on }),
    ...(git === undefined ? {} : { git }),
    ...patch,
  };
  return (
    <PushedScreen arrive={props.arrive} onBack={props.onBack} className="bg-card">
      <header className="flex shrink-0 items-center px-2 pt-[max(0.5rem,var(--safe-top))]">
        <Button
          variant="ghost"
          aria-label={`Back to ${props.backTo}`}
          className="min-h-(--control) gap-1 px-2 text-foreground"
          onClick={props.onBack}
        >
          <ChevronLeft aria-hidden />
          <span className="truncate">{props.backTo}</span>
        </Button>
      </header>
      <ViewerPane
        connection={connection}
        kind={viewerKind(path)}
        path={path}
        on={on}
        control={{ state, onChange: (next) => setPatch((before) => ({ ...before, ...next })) }}
      />
    </PushedScreen>
  );
}
