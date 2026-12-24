import { ViewerMachine, ViewerNamesFile, ViewerReload } from "./viewer-context.ts";
import type { ChangeStatus } from "@doriface/protocol/panels";
import { Badge, IconButton } from "@doriface/ui";
import { FileImage, FileText, type LucideIcon, RotateCw } from "lucide-react";
import { useContext, type ReactNode } from "react";
import { MARK_WORDS } from "../files/file-tree.ts";
import { fileName, type ViewerKind } from "./viewer-kind.ts";
import { crumbsOf } from "./viewer-place.ts";

const ICONS: Readonly<Record<ViewerKind, LucideIcon>> = { text: FileText, image: FileImage, pdf: FileText };

/** Where a file opened from Files lives (ViewerState `root`, `git`, `on`); absent for a file opened another way. */
export type ViewerPlace = { readonly root: string; readonly git?: ChangeStatus; readonly on: string | null };

const capital = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

function PlaceTitle({ path, place }: { readonly path: string; readonly place: ViewerPlace }) {
  const crumbs = crumbsOf(path, place.root);
  const named = useContext(ViewerNamesFile);
  return (
    <>
      {crumbs === null || crumbs.folders.length === 0 ? null : (
        <span data-slot="viewer-crumbs" className="shrink truncate text-muted-foreground">
          {crumbs.folders.join(" / ")} /
        </span>
      )}
      {named ? (
        <span className="shrink-0 truncate font-medium text-foreground">{crumbs?.name ?? fileName(path)}</span>
      ) : null}
      {place.git === undefined ? null : (
        <Badge tone="working" className="shrink-0">
          {capital(MARK_WORDS[place.git])}
        </Badge>
      )}
      <span className="min-w-0 flex-1" />
      <span data-slot="viewer-meta" className="min-w-0 shrink truncate text-xs text-muted-foreground">
        {place.on === null ? "Read-only" : `Read-only · ${place.on}`}
      </span>
    </>
  );
}

/** Reads the file again in place; it turns while the read runs. */
function ReloadButton() {
  const reload = useContext(ViewerReload);
  if (reload === null) return null;
  return (
    <IconButton
      size="sm"
      variant="ghost"
      label="Reload"
      aria-busy={reload.reading}
      icon={<RotateCw aria-hidden className={reload.reading ? "motion-safe:animate-spin" : undefined} />}
      onClick={reload.reload}
    />
  );
}

/**
 * A viewer pane's header: kind icon, name, what the file is (size, dimensions, pages), and its controls (screen 5).
 * A file opened from Files (`place`) shows its path from the space root, its change mark and "Read-only · machine"
 * instead (mockup 01). Reload, last, reads the file again.
 */
export function ViewerHeader({
  kind,
  path,
  where,
  meta,
  place,
  children,
}: {
  readonly kind: ViewerKind;
  readonly path: string;
  readonly where: string;
  readonly meta: string | null;
  readonly place?: ViewerPlace | null;
  readonly children?: ReactNode;
}) {
  const Icon = ICONS[kind];
  const named = useContext(ViewerNamesFile);
  const machine = useContext(ViewerMachine);
  return (
    <header
      data-slot="viewer-header"
      title={where}
      className="flex h-[var(--control-lg)] shrink-0 items-center gap-2 border-b border-border px-3 text-sm"
    >
      {named ? <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" /> : null}
      {place === null || place === undefined ? (
        <>
          {named ? <span className="truncate font-medium text-foreground">{fileName(path)}</span> : null}
          <span data-slot="viewer-meta" className="min-w-0 flex-1 truncate text-xs text-muted-foreground tabular-nums">
            {meta}
          </span>
          {machine === null ? null : (
            <span data-slot="viewer-machine" className="shrink-0 text-xs text-muted-foreground">
              Read-only · {machine}
            </span>
          )}
        </>
      ) : (
        <PlaceTitle path={path} place={place} />
      )}
      {children}
      <ReloadButton />
    </header>
  );
}
