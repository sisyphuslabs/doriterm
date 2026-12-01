import type { HcConnection } from "@doriface/client";
import { Button, cn, EmptyState, SegmentedControl, Spinner } from "@doriface/ui";
import { FileWarning, GitBranch } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { CHANGES_COMMITTED } from "./changes-kind.ts";
import type { DiffMode } from "./diff-view.tsx";
import { patchCounts, readDiff, type GitRead } from "./read-changes.ts";

export type { DiffMode };

const DiffView = lazy(() => import("./diff-view.tsx"));

const Reading = ({ className }: { readonly className: string }) => (
  <p role="status" className={cn("flex items-center gap-2 text-sm text-muted-foreground", className)}>
    <Spinner /> Reading the diff…
  </p>
);

function useDiff(connection: HcConnection, folder: string, path: string, on: string | null, attempt: number) {
  const [committed, setCommitted] = useState(0);
  useEffect(() => {
    const bump = () => setCommitted((n) => n + 1);
    window.addEventListener(CHANGES_COMMITTED, bump);
    return () => window.removeEventListener(CHANGES_COMMITTED, bump);
  }, []);
  const [read, setRead] = useState<GitRead<string> | "reading">("reading");
  useEffect(() => {
    let current = true;
    setRead("reading");
    readDiff(connection, folder, path, on).then(
      (diff) => current && setRead(diff),
      (error: unknown) =>
        current && setRead({ kind: "refused", reason: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      current = false;
    };
  }, [connection, folder, path, on, attempt, committed]);
  return read;
}

export function DiffCard(props: {
  readonly connection: HcConnection;
  readonly folder: string;
  readonly path: string;
  readonly on: string | null;
}) {
  const { connection, folder, path, on } = props;
  const [attempt, setAttempt] = useState(0);
  const read = useDiff(connection, folder, path, on, attempt);
  return (
    <div
      aria-label={`${path} diff`}
      role="region"
      data-slot="diff-card"
      tabIndex={0}
      className="overflow-hidden rounded-lg border border-border bg-card py-2 outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
    >
      {read === "reading" ? (
        <Reading className="p-2" />
      ) : read.kind === "refused" ? (
        <p className="flex items-center gap-2 p-2 font-sans text-sm text-muted-foreground">
          Can't read the diff: {read.reason}
          <Button size="sm" onClick={() => setAttempt((n) => n + 1)}>
            Retry
          </Button>
        </p>
      ) : (
        <Suspense fallback={<Reading className="p-2" />}>
          <DiffView patch={read.value} mode="inline" />
        </Suspense>
      )}
    </div>
  );
}

/** One changed file's diff against HEAD, read on its machine through hc, as a pane of the layout (design screen 2). */
export function DiffPane(props: {
  readonly connection: HcConnection;
  readonly folder: string;
  readonly path: string;
  readonly on: string | null;
  readonly mode: DiffMode;
  readonly onMode: (mode: DiffMode) => void;
}) {
  const { connection, folder, path, on, mode, onMode } = props;
  const [attempt, setAttempt] = useState(0);
  const read = useDiff(connection, folder, path, on, attempt);
  const counts = read !== "reading" && read.kind === "read" ? patchCounts(read.value) : null;
  return (
    <section
      aria-label={`${path} diff`}
      data-slot="diff"
      className="flex min-h-0 min-w-0 flex-1 flex-col rounded-lg border border-border bg-card"
    >
      <header className="flex h-(--tabbar-height) shrink-0 items-center gap-2 border-b border-border px-3 text-sm">
        <GitBranch aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate font-medium text-foreground [direction:rtl] text-left">
          <bdi>{path}</bdi>
        </span>
        <span className="flex flex-1 shrink-0 items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground">
          vs HEAD
          {counts === null ? null : (
            <span data-slot="diff-counts" className="tabular-nums">
              {"\u00b7"} +{counts.added} {"\u2212"}
              {counts.removed}
            </span>
          )}
        </span>
        <SegmentedControl
          label="Diff layout"
          compact
          value={mode}
          onValueChange={onMode}
          options={[
            { value: "inline", label: "Inline" },
            { value: "split", label: "Split" },
          ]}
        />
      </header>
      {read === "reading" ? (
        <Reading className="p-4" />
      ) : read.kind === "refused" ? (
        <EmptyState
          icon={<FileWarning aria-hidden />}
          title={`Can't read the diff of ${path}`}
          description={read.reason}
          actions={<Button onClick={() => setAttempt((n) => n + 1)}>Retry</Button>}
        />
      ) : read.value.trim() === "" ? (
        <p className="p-4 text-sm text-muted-foreground">{path} has no text changes to show.</p>
      ) : (
        <Suspense fallback={<Reading className="p-4" />}>
          {mode === "split" ? (
            <div
              data-slot="diff-sides"
              className="grid shrink-0 grid-cols-2 border-b border-border text-xs text-muted-foreground"
            >
              <span className="border-r border-border px-3 py-1">HEAD</span>
              <span className="px-3 py-1">Working tree</span>
            </div>
          ) : null}
          <div
            data-slot="diff-body"
            tabIndex={0}
            className="flex min-h-0 flex-1 flex-col py-2 outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
          >
            <DiffView patch={read.value} mode={mode} />
          </div>
        </Suspense>
      )}
    </section>
  );
}
