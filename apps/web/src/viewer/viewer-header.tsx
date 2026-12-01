import { FileImage, FileText, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { fileName, type ViewerKind } from "./viewer-kind.ts";

const ICONS: Readonly<Record<ViewerKind, LucideIcon>> = { text: FileText, image: FileImage, pdf: FileText };

/** A viewer pane's header: kind icon, name, what the file is (size, dimensions, pages), and its controls (screen 5). */
export function ViewerHeader({
  kind,
  path,
  where,
  meta,
  children,
}: {
  readonly kind: ViewerKind;
  readonly path: string;
  readonly where: string;
  readonly meta: string | null;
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
      <span className="truncate font-medium text-foreground">{fileName(path)}</span>
      <span data-slot="viewer-meta" className="min-w-0 flex-1 truncate text-xs text-muted-foreground tabular-nums">
        {meta}
      </span>
      {children}
    </header>
  );
}
