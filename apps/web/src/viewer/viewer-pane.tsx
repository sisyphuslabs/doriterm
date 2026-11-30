import type { HcConnection } from "@doriface/client";
import { Button, EmptyState, Spinner } from "@doriface/ui";
import { FileWarning } from "lucide-react";
import { useEffect, useState } from "react";
import { ImageView } from "./image-view.tsx";
import { readFile, type FileRead } from "./read-file.ts";
import { ViewerHeader } from "./viewer-header.tsx";
import { fileName, formatSize, imageType, looksBinary, type ViewerKind } from "./viewer-kind.ts";

type Shown =
  | { readonly phase: "reading" }
  | ({ readonly phase: "done" } & FileRead)
  | { readonly phase: "failed"; readonly reason: string };

function useFile(connection: HcConnection, path: string, on: string | null, attempt: number): Shown {
  const [shown, setShown] = useState<Shown>({ phase: "reading" });
  useEffect(() => {
    let current = true;
    setShown({ phase: "reading" });
    readFile(connection, path, on).then(
      (read) => current && setShown({ phase: "done", ...read }),
      (error: unknown) =>
        current && setShown({ phase: "failed", reason: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      current = false;
    };
  }, [connection, path, on, attempt]);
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

type BodyProps = {
  readonly kind: ViewerKind;
  readonly path: string;
  readonly where: string;
  readonly size: number;
  readonly data: Uint8Array;
};

function Body({ kind, path, where, size, data }: BodyProps) {
  const blob = useBlobUrl(kind === "text" ? null : data, kind === "pdf" ? "application/pdf" : imageType(path));
  if (kind === "image") return blob === null ? null : <ImageView path={path} where={where} url={blob} size={size} />;
  const header = <ViewerHeader kind={kind} path={path} where={where} meta={formatSize(size)} />;
  if (kind === "text") {
    if (looksBinary(data))
      return (
        <>
          {header}
          <p className="p-4 text-sm text-muted-foreground">This file is binary and is not shown as text.</p>
        </>
      );
    return (
      <>
        {header}
        <pre
          data-slot="viewer-text"
          className="min-h-0 flex-1 overflow-auto p-4 font-mono text-sm leading-5 text-foreground"
        >
          {new TextDecoder().decode(data)}
        </pre>
      </>
    );
  }
  if (blob === null) return null;
  return (
    <>
      {header}
      <iframe title={fileName(path)} src={blob} className="min-h-0 flex-1 border-0 bg-white" />
    </>
  );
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
}: {
  readonly connection: HcConnection;
  readonly kind: ViewerKind;
  readonly path: string;
  readonly on: string | null;
}) {
  const [attempt, setAttempt] = useState(0);
  const shown = useFile(connection, path, on, attempt);
  const where = on === null ? path : `${on}:${path}`;
  return (
    <section
      aria-label={`${fileName(path)} viewer`}
      data-slot="viewer"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-card"
    >
      {shown.phase === "done" && shown.kind === "read" ? null : (
        <ViewerHeader
          kind={kind}
          path={path}
          where={where}
          meta={shown.phase === "done" && shown.kind === "too-large" ? formatSize(shown.size) : null}
        />
      )}
      {shown.phase === "reading" ? (
        <p role="status" className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
          <Spinner /> Reading {fileName(path)}…
        </p>
      ) : shown.phase === "failed" || shown.kind === "refused" || shown.kind === "too-large" ? (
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
                ? `${formatSize(shown.size)} is more than a preview reads.`
                : shown.reason
          }
          actions={<Button onClick={() => setAttempt((n) => n + 1)}>Retry</Button>}
        />
      ) : (
        <Body kind={kind} path={path} where={where} size={shown.size} data={shown.data} />
      )}
    </section>
  );
}
