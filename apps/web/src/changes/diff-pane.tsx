import type { HcConnection } from "@doriface/client";
import type { DiffLine } from "@doriface/protocol";
import { Button, cn, EmptyState, SegmentedControl, Spinner } from "@doriface/ui";
import { FileWarning, GitBranch } from "lucide-react";
import { useEffect, useState } from "react";
import { CHANGES_COMMITTED } from "./changes-kind.ts";
import { readDiff, type GitRead } from "./read-changes.ts";

export type DiffMode = "inline" | "split";

const MARK = { added: "+", removed: "\u2212", context: "", gap: "" } as const;
const WASH = { added: "bg-diff-added", removed: "bg-diff-removed", context: "", gap: "" } as const;
const SPOKEN = { added: "added", removed: "removed", context: "", gap: "" } as const;

function Row({ line, number }: { readonly line: DiffLine; readonly number: number | null }) {
  if (line.kind === "gap") {
    return (
      <div className="px-3 py-1 text-xs text-muted-foreground">
        {line.text === "" ? "\u22ef" : `\u22ef ${line.text}`}
      </div>
    );
  }
  return (
    <div className={cn("grid grid-cols-[3rem_1.5rem_1fr] rounded-xs", WASH[line.kind])}>
      <span className="pr-3 text-right text-muted-foreground tabular-nums select-none">{number ?? ""}</span>
      <span className="text-foreground select-none" aria-label={SPOKEN[line.kind] || undefined}>
        {MARK[line.kind]}
      </span>
      <span className="whitespace-pre text-foreground">{line.text}</span>
    </div>
  );
}

const shownNumber = (line: DiffLine): number | null => line.new ?? line.old;

function Inline({ lines }: { readonly lines: readonly DiffLine[] }) {
  return lines.map((line, at) => <Row key={at} line={line} number={shownNumber(line)} />);
}

function sideBySideRows(lines: readonly DiffLine[]): ReadonlyArray<readonly [DiffLine | null, DiffLine | null]> {
  const out: Array<readonly [DiffLine | null, DiffLine | null]> = [];
  let removed: DiffLine[] = [];
  let added: DiffLine[] = [];
  const flush = () => {
    for (let at = 0; at < Math.max(removed.length, added.length); at += 1)
      out.push([removed[at] ?? null, added[at] ?? null]);
    removed = [];
    added = [];
  };
  for (const line of lines) {
    if (line.kind === "removed") removed.push(line);
    else if (line.kind === "added") added.push(line);
    else {
      flush();
      out.push([line, line]);
    }
  }
  flush();
  return out;
}

function Split({ lines }: { readonly lines: readonly DiffLine[] }) {
  return sideBySideRows(lines).map(([left, right], at) => (
    <div key={at} className="grid grid-cols-2 gap-2">
      {left === null ? <div /> : <Row line={left} number={left.old} />}
      {right === null ? <div /> : <Row line={right} number={right.new} />}
    </div>
  ));
}

function useDiff(connection: HcConnection, folder: string, path: string, on: string | null, attempt: number) {
  const [committed, setCommitted] = useState(0);
  useEffect(() => {
    const bump = () => setCommitted((n) => n + 1);
    window.addEventListener(CHANGES_COMMITTED, bump);
    return () => window.removeEventListener(CHANGES_COMMITTED, bump);
  }, []);
  const [read, setRead] = useState<GitRead<readonly DiffLine[]> | "reading">("reading");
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
      className="outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring overflow-x-auto rounded-lg border border-border bg-card px-2 py-2 font-mono text-xs leading-5"
    >
      {read === "reading" ? (
        <p role="status" className="flex items-center gap-2 p-2 font-sans text-sm text-muted-foreground">
          <Spinner /> Reading the diff…
        </p>
      ) : read.kind === "refused" ? (
        <p className="flex items-center gap-2 p-2 font-sans text-sm text-muted-foreground">
          Can't read the diff: {read.reason}
          <Button size="sm" onClick={() => setAttempt((n) => n + 1)}>
            Retry
          </Button>
        </p>
      ) : (
        <div className="w-max min-w-full">
          <Inline lines={read.value} />
        </div>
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
        <span className="flex-1 shrink-0 text-xs whitespace-nowrap text-muted-foreground">vs HEAD</span>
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
        <p role="status" className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
          <Spinner /> Reading the diff…
        </p>
      ) : read.kind === "refused" ? (
        <EmptyState
          icon={<FileWarning aria-hidden />}
          title={`Can't read the diff of ${path}`}
          description={read.reason}
          actions={<Button onClick={() => setAttempt((n) => n + 1)}>Retry</Button>}
        />
      ) : read.value.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">{path} has no text changes to show.</p>
      ) : (
        <div
          data-slot="diff-body"
          tabIndex={0}
          className="min-h-0 flex-1 overflow-auto px-3 py-3 font-mono text-sm leading-5 outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
        >
          {/* As wide as the longest line, so a wash runs under the whole line when it scrolls sideways. */}
          <div className="w-max min-w-full">
            {mode === "inline" ? <Inline lines={read.value} /> : <Split lines={read.value} />}
          </div>
        </div>
      )}
    </section>
  );
}
