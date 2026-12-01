import type { HcConnection } from "@doriface/client";
import { Button, Dialog, Notice, Skeleton } from "@doriface/ui";
import { useEffect, useState } from "react";
import { stripControls } from "./command-label.ts";

export interface PeekDialogProps {
  readonly connection: HcConnection;
  /** The terminal looked at, or null while no peek is open. */
  readonly address: string | null;
  readonly title: string;
  readonly onClose: () => void;
}

type Seen =
  | { readonly kind: "loading" }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "error"; readonly why: string };

const PEEK_LINES = 40;

/** The last lines a terminal printed, read once from hc (`terminal.read`), shown without opening or restoring it. */
export function PeekDialog({ connection, address, title, onClose }: PeekDialogProps) {
  const [seen, setSeen] = useState<Seen>({ kind: "loading" });
  useEffect(() => {
    if (address === null) return;
    let live = true;
    setSeen({ kind: "loading" });
    connection
      .call("terminal.read", { terminal: address, lines: PEEK_LINES })
      .then((read) => live && setSeen({ kind: "text", text: read.text }))
      .catch(
        (cause: unknown) =>
          live && setSeen({ kind: "error", why: cause instanceof Error ? cause.message : String(cause) }),
      );
    return () => {
      live = false;
    };
  }, [connection, address]);
  if (address === null) return null;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Peek: ${title}`}
      description="The last lines it printed. Nothing is restored or sent."
      actions={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      {seen.kind === "loading" ? <Skeleton className="h-40 w-full" /> : null}
      {seen.kind === "error" ? (
        <Notice tone="error" title="Could not read it">
          {seen.why}
        </Notice>
      ) : null}
      {seen.kind === "text" ? (
        <pre className="max-h-80 overflow-auto rounded-md bg-background p-3 font-mono text-sm whitespace-pre-wrap text-foreground">
          {seen.text.split("\n").map(stripControls).join("\n") || "It printed nothing."}
        </pre>
      ) : null}
    </Dialog>
  );
}
