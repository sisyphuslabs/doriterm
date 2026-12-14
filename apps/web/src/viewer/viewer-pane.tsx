import type { HcConnection } from "@doriface/client";
import { Button, EmptyState, Spinner } from "@doriface/ui";
import { ExternalLink, FileWarning, FolderOpen } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { ImageView } from "./image-view.tsx";
import { PdfView } from "./pdf-view.tsx";
import { readFile, readViewerFile, tooLargeMessage, type FileRead } from "./read-file.ts";
import { TextView } from "./text-view.tsx";
import { type SystemOpen, useSystemOpen } from "./use-system-open.ts";
import type { ViewerControl } from "./viewer-control.ts";
import { ViewerHeader, ViewerMachine, type ViewerPlace } from "./viewer-header.tsx";
import { fileName, formatSize, imageType, looksBinary, type ViewerKind } from "./viewer-kind.ts";

type Shown =
  | { readonly phase: "reading" }
  | ({ readonly phase: "done"; readonly on: string | null } & FileRead)
  | { readonly phase: "failed"; readonly reason: string };

function useFile(connection: HcConnection, path: string, on: string | null, attempt: number, fallback: boolean): Shown {
  const [shown, setShown] = useState<Shown>({ phase: "reading" });
  useEffect(() => {
    let current = true;
    setShown({ phase: "reading" });
    readViewerFile(connection, path, on, fallback).then(
      (read) => current && setShown({ phase: "done", ...read }),
      (error: unknown) =>
        current && setShown({ phase: "failed", reason: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      current = false;
    };
  }, [connection, path, on, attempt, fallback]);
  return shown;
}

/** An object URL for the bytes while the pane shows them, revoked as it changes or goes. */
function useBlobUrl(data: Uint8Array | null, type: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (data === null) return setUrl(null);
    const made = URL.createObjectURL(new Blob([new Uint8Array(data)], { type }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [data, type]);
  return url;
}

/** The text viewer's place from the pane's state when Files opened it (it wrote `root`); null keeps today's header. */
function placeOf(kind: ViewerKind, control: ViewerControl): ViewerPlace | null {
  const state = control.state;
  if (kind !== "text" || state?.root === undefined) return null;
  return { root: state.root, on: state.on ?? null, ...(state.git === undefined ? {} : { git: state.git }) };
}

/** Open in default app and Show in folder for a file this computer holds; for another machine's, why not (#3411). */
function SystemActions({
  path,
  on,
  system,
}: {
  readonly path: string;
  readonly on: string | null;
  readonly system: SystemOpen | null;
}) {
  if (system === null)
    return on === null ? null : (
      <p className="text-sm text-muted-foreground">This file is on {on}. Open it in an app on that computer.</p>
    );
  return (
    <div className="flex flex-wrap justify-center gap-2">
      <Button onClick={() => system.open(path, "open")}>
        <ExternalLink aria-hidden /> Open in default app
      </Button>
      <Button variant="ghost" onClick={() => system.open(path, "reveal")}>
        <FolderOpen aria-hidden /> {system.mac ? "Show in Finder" : "Show in folder"}
      </Button>
    </div>
  );
}

type BodyProps = {
  readonly connection: HcConnection;
  readonly on: string | null;
  readonly kind: ViewerKind;
  readonly path: string;
  readonly where: string;
  readonly size: number;
  readonly data: Uint8Array;
  readonly control: ViewerControl;
  readonly system: SystemOpen | null;
};

function Body({ connection, on, kind, path, where, size, data, control, system }: BodyProps) {
  const blob = useBlobUrl(kind === "image" ? data : null, imageType(path));
  const readImage = useCallback(
    async (image: string): Promise<string | null> => {
      const read = await readFile(connection, image, on);
      return read.kind === "read"
        ? URL.createObjectURL(new Blob([new Uint8Array(read.data)], { type: imageType(image) }))
        : null;
    },
    [connection, on],
  );
  if (kind === "image")
    return blob === null ? null : <ImageView path={path} where={where} url={blob} size={size} control={control} />;
  if (kind === "pdf") return <PdfView path={path} where={where} data={data} size={size} control={control} />;
  const header = (controls?: ReactNode) => (
    <ViewerHeader kind={kind} path={path} where={where} meta={formatSize(size)} place={placeOf(kind, control)}>
      {controls}
    </ViewerHeader>
  );
  if (kind === "text") {
    if (looksBinary(data))
      return (
        <>
          {header()}
          <EmptyState
            icon={<FileWarning aria-hidden />}
            title={`Can't preview ${fileName(path)}`}
            description="This file is binary and is not shown as text."
            actions={<SystemActions path={path} on={on} system={system} />}
          />
        </>
      );
    return <TextView path={path} data={data} size={size} control={control} readImage={readImage} header={header} />;
  }
  return null;
}

/**
 * A read-only file on its machine, read through hc (machine.exec) and bounded in size, as a pane of the layout (#3091).
 * Text, images and PDFs each draw their own way; a missing, unreadable or oversized file says so in place.
 */
export function ViewerPane({
  connection,
  kind,
  path,
  on,
  control,
}: {
  readonly connection: HcConnection;
  readonly kind: ViewerKind;
  readonly path: string;
  readonly on: string | null;
  readonly control: ViewerControl;
}) {
  const [attempt, setAttempt] = useState(0);
  const shown = useFile(connection, path, on, attempt, control.state?.root === undefined);
  const effectiveOn = shown.phase === "done" ? shown.on : on;
  const system = useSystemOpen(connection, effectiveOn);
  const where = `${effectiveOn ?? "local"}:${path}`;
  return (
    <ViewerMachine value={control.state?.root === undefined ? (effectiveOn ?? "local") : null}>
      <section
        aria-label={`${fileName(path)} viewer`}
        data-slot="viewer"
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-card outline-none"
      >
        {shown.phase === "done" && shown.kind === "read" ? null : (
          <ViewerHeader
            kind={kind}
            path={path}
            where={where}
            meta={shown.phase === "done" && shown.kind === "too-large" ? formatSize(shown.size) : null}
            place={placeOf(kind, control)}
          />
        )}
        {shown.phase === "reading" ? (
          <p role="status" className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
            <Spinner /> Reading {fileName(path)}…
          </p>
        ) : shown.phase === "failed" ||
          shown.kind === "refused" ||
          shown.kind === "not-found" ||
          shown.kind === "too-large" ? (
          <EmptyState
            icon={<FileWarning aria-hidden />}
            title={
              shown.phase === "done" && shown.kind === "too-large"
                ? "Too large to preview"
                : `Can't read ${fileName(path)}`
            }
            description={
              shown.phase === "failed"
                ? shown.reason
                : shown.kind === "too-large"
                  ? tooLargeMessage(fileName(path), shown.size)
                  : shown.reason
            }
            actions={
              shown.phase === "done" && shown.kind === "too-large" ? (
                <SystemActions path={path} on={effectiveOn} system={system} />
              ) : (
                <Button onClick={() => setAttempt((n) => n + 1)}>Retry</Button>
              )
            }
          />
        ) : (
          <Body
            connection={connection}
            on={effectiveOn}
            kind={kind}
            path={path}
            where={where}
            size={shown.size}
            data={shown.data}
            control={control}
            system={system}
          />
        )}
      </section>
    </ViewerMachine>
  );
}
