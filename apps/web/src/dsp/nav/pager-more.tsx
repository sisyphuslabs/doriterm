import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { Glyph } from "../icons.tsx";
import { useSurface } from "../interaction.tsx";
import { num, str } from "../props.ts";
import { Ring } from "./pager-parts.tsx";
import { formatCount, moreState } from "./pages.ts";

function leftText({ left, pagesLeft }: ReturnType<typeof moreState>): string | undefined {
  if (left !== undefined) return `${formatCount(left)} left`;
  if (pagesLeft === undefined || pagesLeft <= 0) return undefined;
  return `${formatCount(pagesLeft)} page${pagesLeft === 1 ? "" : "s"} left`;
}

export function PagerMore({
  node,
  page,
  pageCount,
}: {
  readonly node: DspNode;
  readonly page: number;
  readonly pageCount: number;
}): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const loading = p["loading"] === true;
  const label = str(p["label"]);
  const ofLabel = label === undefined ? "" : ` ${label}`;
  const total = num(p["total"]);
  const state = moreState(page, pageCount, p["total"], p["size"], p["pages"]);
  const left = state.done ? undefined : leftText(state);
  const inert = state.done || loading || surface === null;
  return (
    <div
      role="button"
      aria-disabled={inert || undefined}
      aria-busy={loading || undefined}
      aria-label={str(p["aria"])}
      title={str(p["title"])}
      data-variant="more"
      onMouseDown={(event) => event.preventDefault()}
      onClick={inert ? undefined : () => surface.send({ ev: "action", id: node.id, act: "more" })}
      className={cn(
        "flex min-w-0 items-center justify-center gap-2 border-t border-border pt-2 text-[13px]",
        inert ? "cursor-default" : "group cursor-pointer",
      )}
    >
      {state.done ? (
        <span className="text-muted-foreground">
          {total === undefined ? `All${ofLabel} shown` : `All ${formatCount(total)}${ofLabel} shown`}
        </span>
      ) : (
        <span
          className={cn(
            "inline-flex h-7 items-center gap-1.5 rounded-lg px-3 font-medium text-primary transition-colors duration-150 motion-reduce:transition-none",
            !inert && "group-hover:bg-primary/10",
          )}
        >
          {loading ? <Ring /> : null}
          <span>
            {loading
              ? "Loading…"
              : `Show ${state.offer === undefined ? "more" : `${formatCount(state.offer)} more`}${ofLabel}`}
          </span>
          {loading ? null : <Glyph name="chev" size={12} />}
        </span>
      )}
      {left === undefined ? null : <span className="text-muted-foreground tabular-nums">· {left}</span>}
    </div>
  );
}
