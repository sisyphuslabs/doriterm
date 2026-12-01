import type { ChangeStatus } from "@doriface/protocol/panels";
import { Badge } from "@doriface/ui";
import { FileImage, FileText, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { MARK_WORDS } from "../files/file-tree-view.tsx";
import { fileName, type ViewerKind } from "./viewer-kind.ts";
import { ViewerCloseButton } from "./viewer-close.tsx";
import { crumbsOf } from "./viewer-place.ts";

const ICONS: Readonly<Record<ViewerKind, LucideIcon>> = { text: FileText, image: FileImage, pdf: FileText };

/** Where a file opened from Files lives (ViewerState `root`, `git`, `on`); absent for a file opened another way. */
export type ViewerPlace = { readonly root: string; readonly git?: ChangeStatus; readonly on: string | null };

const capital = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

function PlaceTitle({ path, place }: { readonly path: string; readonly place: ViewerPlace }) {
  const crumbs = crumbsOf(path, place.root);
  return (
    <>
      {crumbs === null || crumbs.folders.length === 0 ? null : (
        <span data-slot="viewer-crumbs" className="shrink truncate text-muted-foreground">
          {crumbs.folders.join(" / ")} /
        </span>
      )}
      <span className="shrink-0 truncate font-medium text-foreground">{crumbs?.name ?? fileName(path)}</span>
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

/**
 * A viewer pane's header: kind icon, name, what the file is (size, dimensions, pages), and its controls (screen 5).
 * A file opened from Files (`place`) shows its path from the space root, its change mark and "Read-only · machine"
 * instead (mockup 01).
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
  return (
    <header
      data-slot="viewer-header"
      title={where}
      className="flex h-[var(--control-lg)] shrink-0 items-center gap-2 border-b border-border px-3 text-sm"
    >
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      {place === null || place === undefined ? (
        <>
          <span className="truncate font-medium text-foreground">{fileName(path)}</span>
          <span data-slot="viewer-meta" className="min-w-0 flex-1 truncate text-xs text-muted-foreground tabular-nums">
            {meta}
          </span>
        </>
      ) : (
        <PlaceTitle path={path} place={place} />
      )}
      {children}
      <ViewerCloseButton />
    </header>
  );
}
