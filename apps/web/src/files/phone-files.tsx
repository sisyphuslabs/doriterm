import { type DirEntry, markAt } from "@doriface/protocol";
import type { ChangeStatus } from "@doriface/protocol/panels";
import { Button, cn, IconButton, Spinner, TechnicalDetails } from "@doriface/ui";
import { ChevronLeft, File, FileText, Folder, Image, Search } from "lucide-react";
import type { FileTree } from "./use-file-tree.ts";

/** The last file opened on any device, shown under the list (design, screen 9). */
export interface RecentFile {
  readonly path: string;
  readonly detail: string;
  /** When the file was last written, in full, for the card's accessible name (the line shows it relative). */
  readonly written?: string;
}

export interface PhoneFilesProps {
  readonly tree: FileTree;
  readonly title: string;
  readonly where: string;
  readonly recent: RecentFile | null;
  readonly onBack: () => void;
  readonly onSearch: () => void;
  readonly onEntry: (entry: DirEntry) => void;
  readonly onRecent: (path: string) => void;
  /** False inside a space's screen, whose nav bar names it: the folder's own header (Back, name, search) is left out. */
  readonly header?: boolean;
}

const WORDS: Readonly<Record<ChangeStatus, string>> = {
  M: "modified",
  A: "added",
  D: "deleted",
  R: "renamed",
  U: "conflicted",
  "?": "untracked",
};

const TEXT = new Set(["pdf"]);
const IMAGE = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg"]);

function EntryIcon({ entry }: { readonly entry: DirEntry }) {
  const ext = entry.name.slice(entry.name.lastIndexOf(".") + 1).toLowerCase();
  const Icon = entry.kind === "dir" ? Folder : IMAGE.has(ext) ? Image : TEXT.has(ext) ? FileText : File;
  return <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
}

const ROW = cn(
  "flex min-h-12 w-full items-center gap-2.5 rounded-md px-1 text-left text-base text-foreground",
  "outline-none active:bg-selected",
  "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
);

/** The phone's Files destination: one folder per screen, its git letters, and the last file opened anywhere. */
export function PhoneFiles(props: PhoneFilesProps) {
  const { tree, title, where, recent, onBack, onSearch, onEntry, onRecent, header = true } = props;
  const read = tree.state.folders.get("") ?? { phase: "reading" as const };
  const mark = (entry: DirEntry): ChangeStatus | undefined =>
    tree.marks === null || entry.kind === "dir"
      ? undefined
      : markAt(tree.marks, tree.base === "" ? entry.name : `${tree.base}/${entry.name}`);
  return (
    <section
      aria-label={`Files in ${title}`}
      data-slot="phone-files"
      className="flex min-h-0 flex-1 flex-col bg-canvas"
    >
      {header ? (
        <header className="grid shrink-0 grid-cols-[auto_1fr_auto] items-center px-2 pt-[max(0.5rem,var(--safe-top))]">
          <IconButton label="Back" size="md" icon={<ChevronLeft />} onClick={onBack} />
          <h1 className="truncate text-center text-base font-medium text-foreground">{title}</h1>
          <IconButton label="Search files" size="md" icon={<Search />} onClick={onSearch} />
        </header>
      ) : null}
      <p className={cn("shrink-0 truncate pb-2 text-xs text-muted-foreground", header ? "px-6" : "px-4 pt-3")}>
        {where}
      </p>
      <div data-slot="phone-files-list" className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-4">
        {read.phase === "reading" ? (
          <p role="status" className="flex items-center gap-2 p-2 text-base text-muted-foreground">
            <Spinner /> Reading {title}…
          </p>
        ) : read.phase === "failed" ? (
          <div className="flex flex-col items-start gap-3 p-2 text-base text-muted-foreground">
            <div className="w-full">
              <p>Can't list this folder.</p>
              <TechnicalDetails details={read.reason} label={`listing ${title}`} />
            </div>
            <Button onClick={() => tree.retry("")}>Retry</Button>
          </div>
        ) : read.entries.length === 0 ? (
          <p className="p-2 text-base text-muted-foreground">This folder is empty.</p>
        ) : (
          <ul aria-label="Files" className="flex flex-col">
            {read.entries
              .filter((entry) => !(entry.kind === "dir" && entry.name === ".git"))
              .map((entry) => {
                const letter = mark(entry);
                return (
                  <li key={entry.name}>
                    <button
                      type="button"
                      className={ROW}
                      aria-label={letter === undefined ? entry.name : `${entry.name}, ${WORDS[letter]}`}
                      onClick={() => onEntry(entry)}
                    >
                      <EntryIcon entry={entry} />
                      <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                      {letter === undefined ? null : (
                        <span aria-hidden className="shrink-0 pr-1 text-sm font-medium text-status-working-text">
                          {letter}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
          </ul>
        )}
        {read.phase === "read" && read.limited ? (
          <p className="px-1 pt-2 text-xs text-muted-foreground">Showing the first 500 entries of this folder.</p>
        ) : null}
        {recent === null ? null : (
          <button
            type="button"
            data-slot="recent-file"
            aria-label={`${recent.path}, ${recent.detail}${recent.written === undefined ? "" : `, last written ${recent.written}`}`}
            onClick={() => onRecent(recent.path)}
            className={cn(
              "mt-6 flex min-h-12 flex-col items-start gap-0.5 rounded-lg bg-raised px-3.5 py-3 text-left",
              "outline-none active:bg-selected",
              "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring",
            )}
          >
            <span className="text-sm font-semibold text-foreground">{recent.path}</span>
            <span className="text-xs text-muted-foreground">{recent.detail}</span>
          </button>
        )}
      </div>
    </section>
  );
}
