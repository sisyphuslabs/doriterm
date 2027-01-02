import type { ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { useSurface } from "../interaction.tsx";
import { useAsked } from "../popover.tsx";
import { num, str } from "../props.ts";
import { PagerMore } from "./pager-more.tsx";
import { PagerPages } from "./pager-pages.tsx";
import { Ring, StepButton } from "./pager-parts.tsx";
import { clampPage, formatCount, pagerPageCount, pagerRange } from "./pages.ts";

function RangeLabel({
  page,
  pageCount,
  total,
  size,
  pages,
  label,
  loading,
}: {
  readonly page: number;
  readonly pageCount: number;
  readonly total: unknown;
  readonly size: unknown;
  readonly pages: unknown;
  readonly label: string | undefined;
  readonly loading: boolean;
}): ReactNode {
  const range = pagerRange(page, pageCount, total, size, pages);
  const content =
    range === undefined ? (
      <span className="tabular-nums">
        <span className="text-muted-foreground">Page</span>{" "}
        <span className="font-medium text-foreground">{formatCount(page)}</span>{" "}
        <span className="text-muted-foreground">of</span>{" "}
        <span className="font-medium text-foreground">{formatCount(pageCount)}</span>
      </span>
    ) : range.start === 0 && range.end === 0 ? (
      <span className="tabular-nums">
        <span className="font-medium text-foreground">0</span> <span className="text-muted-foreground">of</span>{" "}
        <span className="font-medium text-foreground">0</span>
        {label === undefined ? null : <span className="text-muted-foreground"> {label}</span>}
      </span>
    ) : (
      <span className="tabular-nums">
        <span className="font-medium text-foreground">
          {formatCount(range.start)}–{formatCount(range.end)}
        </span>{" "}
        <span className="text-muted-foreground">of</span>{" "}
        <span className="font-medium text-foreground">{formatCount(num(total) ?? 0)}</span>
        {label === undefined ? null : <span className="text-muted-foreground"> {label}</span>}
      </span>
    );
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      {content}
      {loading ? <Ring /> : null}
    </span>
  );
}

export function Pager({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const pageCount = pagerPageCount(p["pages"], p["total"], p["size"]);
  const [askedPage, askPage] = useAsked<number>(p["page"]);
  const page = clampPage(askedPage ?? num(p["page"]) ?? 1, pageCount);
  const loading = p["loading"] === true;
  const aria = str(p["aria"]);
  const title = str(p["title"]);

  const goTo = (target: number): void => {
    if (surface === null) return;
    const next = clampPage(target, pageCount);
    if (next === page) return;
    askPage(next);
    surface.send({ ev: "change", id: node.id, value: next });
  };

  if (p["variant"] === "more") return <PagerMore node={node} page={page} pageCount={pageCount} />;
  if (p["variant"] === "pages") {
    return <PagerPages page={page} pageCount={pageCount} loading={loading} aria={aria} title={title} onPage={goTo} />;
  }

  return (
    <nav
      aria-label={aria ?? "Pagination"}
      aria-busy={loading || undefined}
      title={title}
      data-variant="range"
      className="flex min-w-0 items-center justify-between gap-3 text-[13px]"
    >
      <RangeLabel
        page={page}
        pageCount={pageCount}
        total={p["total"]}
        size={p["size"]}
        pages={p["pages"]}
        label={str(p["label"])}
        loading={loading}
      />
      <div className="inline-flex shrink-0 items-center rounded-lg border border-border">
        <StepButton dir="prev" disabled={page <= 1} onClick={() => goTo(page - 1)} />
        <span aria-hidden="true" className="h-4 w-px bg-border" />
        <StepButton dir="next" disabled={page >= pageCount} onClick={() => goTo(page + 1)} />
      </div>
    </nav>
  );
}
