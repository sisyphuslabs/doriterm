import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import { Ring, StepButton } from "./pager-parts.tsx";
import { formatCount, pageWindow } from "./pages.ts";

export function PagerPages({
  page,
  pageCount,
  loading,
  aria,
  title,
  onPage,
}: {
  readonly page: number;
  readonly pageCount: number;
  readonly loading: boolean;
  readonly aria: string | undefined;
  readonly title: string | undefined;
  readonly onPage: (page: number) => void;
}): ReactNode {
  const slotWidth = `calc(${String(pageCount).length}ch + 1.25rem)`;
  return (
    <nav
      aria-label={aria ?? "Pagination"}
      aria-busy={loading || undefined}
      title={title}
      data-variant="pages"
      className="flex min-w-0 flex-wrap items-center justify-center gap-1 text-[13px]"
    >
      <StepButton dir="prev" disabled={page <= 1} onClick={() => onPage(page - 1)} />
      {pageWindow(page, pageCount).map((slot, index) =>
        slot === "gap" ? (
          <span
            key={`gap-${index}`}
            aria-hidden="true"
            className="inline-flex h-7 items-center justify-center text-muted-foreground tabular-nums"
            style={{ width: slotWidth }}
          >
            …
          </span>
        ) : (
          <button
            key={slot}
            type="button"
            tabIndex={-1}
            aria-label={`Page ${slot}`}
            aria-current={slot === page ? "page" : undefined}
            onMouseDown={(event) => event.preventDefault()}
            onClick={slot === page ? undefined : () => onPage(slot)}
            className={cn(
              "inline-flex h-7 items-center justify-center rounded-md tabular-nums transition-colors duration-150 motion-reduce:transition-none",
              slot === page
                ? "bg-primary/15 font-medium text-primary ring-1 ring-primary/25"
                : "cursor-pointer text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
            style={{ width: slotWidth }}
          >
            {slot === page && loading ? <Ring /> : formatCount(slot)}
          </button>
        ),
      )}
      <StepButton dir="next" disabled={page >= pageCount} onClick={() => onPage(page + 1)} />
    </nav>
  );
}
