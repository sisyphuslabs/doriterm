import { markAt } from "@doriface/protocol";
import type { ChangeStatus } from "@doriface/protocol/panels";
import { Button, cn, Spinner } from "@doriface/ui";
import { ChevronDown, ChevronRight, File, FileText, Image } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { type TreeRow, treeRows } from "./file-tree.ts";
import { answerTreeFocus, useTreeFocusAsked } from "./tree-focus.ts";
import type { FileTree } from "./use-file-tree.ts";

export const MARK_WORDS: Readonly<Record<ChangeStatus, string>> = {
  M: "modified",
  A: "added",
  D: "deleted",
  R: "renamed",
  U: "conflicted",
  "?": "untracked",
};

const ICONS: Readonly<Record<string, typeof File>> = {
  pdf: FileText,
  png: Image,
  jpg: Image,
  jpeg: Image,
  gif: Image,
  webp: Image,
  svg: Image,
};

const iconOf = (name: string): typeof File => ICONS[name.slice(name.lastIndexOf(".") + 1).toLowerCase()] ?? File;

const ROW = cn(
  "flex h-(--row) w-full min-w-0 items-center gap-2 rounded-md pr-2 text-left text-sm text-foreground",
  "outline-none hover:bg-hover active:bg-selected aria-selected:bg-selected coarse:min-h-11",
  "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
);

const indent = (depth: number) => ({ paddingLeft: `calc(${depth} * var(--tree-indent) + var(--spacing) * 2)` });

export interface FileTreeViewProps {
  readonly tree: FileTree;
  readonly rootName: string;
  readonly selected: string | null;
  readonly onOpen: (path: string) => void;
}

/** How many frames Open file's ask for the keyboard waits for a dialog to close before it gives up. */
const GIVE_UP_FRAMES = 120;

/** A folder as an ARIA tree: one Tab stop; arrows move, ArrowRight/Left open and close, Enter opens a file. */
export function FileTreeView({ tree, rootName, selected, onOpen }: FileTreeViewProps) {
  const { rows, limited } = treeRows(tree.state);
  const [focus, setFocus] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const entries = rows.filter((row): row is Extract<TreeRow, { kind: "entry" }> => row.kind === "entry");
  const stop = entries.find((row) => row.path === focus) ?? entries.find((row) => row.path === selected) ?? entries[0];

  const move = (path: string | undefined) => {
    if (path === undefined) return;
    setFocus(path);
    list.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)?.focus();
  };

  // Open file's ask lands on the tree's one Tab stop as soon as it has a row (#3201).
  const asked = useTreeFocusAsked();
  const first = stop?.path;
  useEffect(() => {
    if (!asked || first === undefined) return undefined;
    // A dialog that asked (the palette) keeps the keyboard until it has closed, which may move focus nowhere: the row
    // tries each frame until it holds the focus, and gives the ask up after about two seconds of a dialog staying open.
    let frame = 0;
    let tries = 0;
    const take = (): void => {
      const row = list.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(first)}"]`) ?? null;
      if (document.querySelector('[role="dialog"]') === null) row?.focus();
      if (row !== null && document.activeElement === row) return answerTreeFocus();
      tries += 1;
      if (tries > GIVE_UP_FRAMES) return answerTreeFocus();
      frame = requestAnimationFrame(take);
    };
    take();
    return () => cancelAnimationFrame(frame);
  }, [asked, first]);

  const onKey = (event: KeyboardEvent, row: Extract<TreeRow, { kind: "entry" }>) => {
    const at = entries.indexOf(row);
    const folder = row.entry.kind === "dir";
    const parent = row.path.includes("/") ? row.path.slice(0, row.path.lastIndexOf("/")) : undefined;
    const keys: Record<string, () => void> = {
      ArrowDown: () => move(entries[at + 1]?.path),
      ArrowUp: () => move(entries[at - 1]?.path),
      Home: () => move(entries[0]?.path),
      End: () => move(entries.at(-1)?.path),
      ArrowRight: () =>
        folder && !row.open ? tree.toggle(row.path) : folder ? move(entries[at + 1]?.path) : undefined,
      ArrowLeft: () => (folder && row.open ? tree.toggle(row.path) : move(parent)),
      Enter: () => (folder ? tree.toggle(row.path) : onOpen(row.path)),
    };
    const run = keys[event.key];
    if (run === undefined || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    run();
  };

  const mark = (path: string): ChangeStatus | undefined =>
    tree.marks === null ? undefined : markAt(tree.marks, tree.base === "" ? path : `${tree.base}/${path}`);

  return (
    <div
      ref={list}
      role="tree"
      aria-label={`Files in ${rootName}`}
      data-slot="file-tree"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-2 [--tree-indent:1rem]"
    >
      <div role="none" className={cn(ROW, "pointer-events-none")} style={indent(0)}>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{rootName}</span>
      </div>
      {rows.map((row) => {
        if (row.kind === "limited") {
          return (
            <p key={`more:${row.path}`} className="py-1 text-xs text-muted-foreground" style={indent(row.depth + 1)}>
              Showing the first 500 entries of this folder.
            </p>
          );
        }
        if (row.kind === "status") {
          return (
            <div
              key={`status:${row.path}`}
              role="none"
              className="flex min-h-(--row) items-center gap-2 text-sm text-muted-foreground"
              style={indent(row.depth + 1)}
            >
              {row.read.phase === "reading" ? (
                <span role="status" className="flex items-center gap-2">
                  <Spinner /> Reading…
                </span>
              ) : row.read.phase === "failed" ? (
                <>
                  <span className="min-w-0 truncate">Can't list this folder: {row.read.reason}</span>
                  <Button size="sm" variant="ghost" onClick={() => tree.retry(row.path)}>
                    Retry
                  </Button>
                </>
              ) : null}
            </div>
          );
        }
        const folder = row.entry.kind === "dir";
        const letter = folder ? undefined : mark(row.path);
        const Icon = folder ? (row.open ? ChevronDown : ChevronRight) : iconOf(row.entry.name);
        return (
          <button
            key={row.path}
            type="button"
            role="treeitem"
            data-path={row.path}
            aria-level={row.depth + 2}
            aria-selected={row.path === selected}
            aria-expanded={folder ? row.open : undefined}
            aria-label={letter === undefined ? row.entry.name : `${row.entry.name}, ${MARK_WORDS[letter]}`}
            tabIndex={row === stop ? 0 : -1}
            className={ROW}
            style={indent(row.depth + 1)}
            onFocus={() => setFocus(row.path)}
            onKeyDown={(event) => onKey(event, row)}
            onClick={() => (folder ? tree.toggle(row.path) : onOpen(row.path))}
          >
            <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{row.entry.name}</span>
            {letter === undefined ? null : (
              <span aria-hidden className="shrink-0 text-xs font-medium text-status-working-text">
                {letter}
              </span>
            )}
          </button>
        );
      })}
      {limited ? (
        <p className="px-2 py-1 text-xs text-muted-foreground">Showing the first 5,000 entries of this tree.</p>
      ) : null}
    </div>
  );
}
