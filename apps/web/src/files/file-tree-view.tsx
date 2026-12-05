import { markAt } from "@doriface/protocol";
import type { ChangeStatus } from "@doriface/protocol/panels";
import { Button, cn, DelayedSpinner, IconButton, ROW_FEEL, TechnicalDetails } from "@doriface/ui";
import { ChevronDown, ChevronRight, File, FileText, FolderInput, Image } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { opensWithSystem } from "../desktop/open-path.ts";
import { type TreeRow, treeRows } from "./file-tree.ts";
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
  ROW_FEEL,
  "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
);

const indent = (depth: number) => ({ paddingLeft: `calc(${depth} * var(--tree-indent) + var(--spacing) * 2)` });

export interface FileTreeViewProps {
  readonly tree: FileTree;
  readonly rootName: string;
  readonly selected: string | null;
  readonly onOpen: (path: string) => void;
  /** Double-clicking a folder navigates into it as the new root (#3421); single click keeps expand/collapse. */
  readonly onNavigateFolder?: (path: string) => void;
  /** A newly navigated root focuses the selected child, or its first entry. */
  readonly focusTree?: boolean;
  /** Cmd+Click (Ctrl+Click off a Mac) on a file: open it in its default app; absent where that cannot happen (#3411). */
  readonly onSystemOpen?: { readonly mac: boolean; readonly open: (path: string) => void } | undefined;
  /** Shows only the entries whose name holds it, and the folders above them. */
  readonly filter?: string;
}

/** A folder as an ARIA tree: one Tab stop; arrows move, ArrowRight/Left open and close, Enter opens a file. */
export function FileTreeView({
  tree,
  rootName,
  selected,
  onOpen,
  onNavigateFolder,
  focusTree = false,
  onSystemOpen,
  filter = "",
}: FileTreeViewProps) {
  const { rows, limited } = treeRows(tree.state, filter);
  const [focus, setFocus] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const focusedRoot = useRef(false);
  const entries = rows.filter((row): row is Extract<TreeRow, { kind: "entry" }> => row.kind === "entry");
  const stop = entries.find((row) => row.path === focus) ?? entries.find((row) => row.path === selected) ?? entries[0];

  useEffect(() => {
    if (focusTree) list.current?.focus();
  }, [focusTree]);

  useEffect(() => {
    if (!focusTree || focusedRoot.current) return;
    const target = entries.find((row) => row.path === selected) ?? entries[0];
    if (target === undefined) return;
    focusedRoot.current = true;
    setFocus(target.path);
    list.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(target.path)}"]`)?.focus();
  }, [focusTree, selected, entries]);

  const move = (path: string | undefined) => {
    if (path === undefined) return;
    setFocus(path);
    list.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)?.focus();
  };

  const onKey = (event: KeyboardEvent, row: Extract<TreeRow, { kind: "entry" }>) => {
    const at = entries.indexOf(row);
    const folder = row.entry.kind === "dir";
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.key === "ArrowDown") {
      if (folder && onNavigateFolder !== undefined) {
        event.preventDefault();
        onNavigateFolder(row.path);
      }
      return;
    }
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
      " ": () => (folder ? tree.toggle(row.path) : onOpen(row.path)),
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
      tabIndex={-1}
      aria-label={`Files in ${rootName}`}
      data-slot="file-tree"
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-2 [--tree-indent:1rem]",
        // Root navigation focuses across async remounts, where browsers can lose :focus-visible.
        "focus:outline-2 focus:outline-solid focus:-outline-offset-2 focus:outline-ring",
      )}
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
                  <DelayedSpinner /> Reading…
                </span>
              ) : row.read.phase === "failed" ? (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">Can't list this folder</span>
                    <TechnicalDetails details={row.read.reason} label={`listing ${row.path}`} />
                  </span>
                  <Button size="sm" variant="ghost" className="self-start" onClick={() => tree.retry(row.path)}>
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
          <div
            key={row.path}
            role="treeitem"
            data-path={row.path}
            aria-level={row.depth + 2}
            aria-selected={row.path === selected}
            aria-expanded={folder ? row.open : undefined}
            aria-label={letter === undefined ? row.entry.name : `${row.entry.name}, ${MARK_WORDS[letter]}`}
            tabIndex={row === stop ? 0 : -1}
            className={cn(ROW, "relative", folder && onNavigateFolder !== undefined && "pr-9 coarse:pr-12")}
            style={indent(row.depth + 1)}
            onFocus={() => setFocus(row.path)}
            onKeyDown={(event) => {
              if (event.target === event.currentTarget) onKey(event, row);
            }}
            onClick={(event) => {
              if (folder) return tree.toggle(row.path);
              if (onSystemOpen !== undefined && opensWithSystem(event, onSystemOpen.mac))
                return onSystemOpen.open(row.path);
              return onOpen(row.path);
            }}
            onDoubleClick={folder && onNavigateFolder !== undefined ? () => onNavigateFolder(row.path) : undefined}
          >
            <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{row.entry.name}</span>
            {letter === undefined ? null : (
              <span aria-hidden className="shrink-0 text-xs font-medium text-status-working-text">
                {letter}
              </span>
            )}
            {folder && onNavigateFolder !== undefined ? (
              <IconButton
                label={`Browse ${row.entry.name} folder`}
                keys={["Alt", "↓"]}
                icon={<FolderInput aria-hidden className="size-3.5" />}
                tabIndex={-1}
                className="absolute top-0 right-0 size-7 text-muted-foreground coarse:size-11"
                onClick={(event) => {
                  event.stopPropagation();
                  onNavigateFolder(row.path);
                }}
              />
            ) : null}
          </div>
        );
      })}
      {limited ? (
        <p className="px-2 py-1 text-xs text-muted-foreground">Showing the first 5,000 entries of this tree.</p>
      ) : null}
    </div>
  );
}
