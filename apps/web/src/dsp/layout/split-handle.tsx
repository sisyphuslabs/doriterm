import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import type { SplitDir, SplitVariant } from "./sizes.ts";
import type { SplitHandles } from "./use-split-drag.ts";

/** The handle behind pane `at`; it names both panes' shares while it is held. */
export function SplitHandle({
  at,
  dir,
  variant,
  held,
  shares,
  handles,
}: {
  readonly at: number;
  readonly dir: SplitDir;
  readonly variant: SplitVariant;
  readonly held: boolean;
  /** Of the pane in front of it and of the one behind it. */
  readonly shares: readonly [number, number];
  readonly handles: SplitHandles;
}): ReactNode {
  return (
    <div
      role="separator"
      aria-orientation={dir === "row" ? "vertical" : "horizontal"}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(shares[0] * 100)}
      aria-label="Resize panes"
      onPointerDown={(event) => handles.begin(at, event)}
      onPointerMove={(event) => handles.move(at, event)}
      onPointerUp={(event) => handles.end(at, event)}
      onPointerCancel={(event) => handles.cancel(at, event)}
      onLostPointerCapture={(event) => handles.cancel(at, event)}
      onDoubleClick={handles.reset}
      className={cn(
        "group relative z-10 flex shrink-0 touch-none items-center justify-center",
        dir === "row" ? "cursor-col-resize" : "cursor-row-resize",
        variant === "hairline" &&
          cn(
            "bg-border transition-colors duration-150 group-hover:bg-primary/50 motion-reduce:transition-none",
            held && "bg-primary",
            dir === "row" ? "w-px self-stretch" : "h-px w-full",
          ),
        variant === "gutter" && (dir === "row" ? "w-1.5" : "h-1.5 w-full"),
        variant === "tiles" && (dir === "row" ? "w-2" : "h-2 w-full"),
      )}
    >
      {variant === "hairline" ? (
        <>
          <span
            aria-hidden="true"
            className={cn(
              "absolute",
              dir === "row"
                ? "-left-1.5 -right-1.5 inset-y-0 cursor-col-resize"
                : "-bottom-1.5 -top-1.5 inset-x-0 cursor-row-resize",
            )}
          />
          <span
            aria-hidden="true"
            className={cn(
              "absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary shadow-sm transition duration-200 ease-out motion-reduce:transition-none",
              held ? "scale-100 opacity-100" : "scale-0 opacity-0 group-hover:scale-100 group-hover:opacity-100",
              dir === "row" ? "h-6 w-0.5" : "h-0.5 w-6",
            )}
          />
        </>
      ) : null}
      {variant === "gutter" ? (
        <span aria-hidden="true" className={cn("grid gap-0.5", dir === "row" ? "grid-cols-2" : "grid-cols-3")}>
          {Array.from({ length: 6 }, (_, dot) => (
            <span
              key={dot}
              className={cn(
                "size-0.5 rounded-full transition-colors duration-150 motion-reduce:transition-none",
                held ? "bg-primary" : "bg-muted-foreground/40 group-hover:bg-muted-foreground/70",
              )}
            />
          ))}
        </span>
      ) : null}
      {variant === "tiles" ? (
        <span
          aria-hidden="true"
          className={cn(
            "absolute rounded-full bg-primary transition-opacity duration-150 motion-reduce:transition-none",
            held ? "opacity-100" : "opacity-0 group-hover:opacity-60",
            dir === "row" ? "inset-y-0 left-1/2 w-0.5 -translate-x-1/2" : "inset-x-0 top-1/2 h-0.5 -translate-y-1/2",
          )}
        />
      ) : null}
      {held ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-md border border-border bg-card/90 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-foreground shadow-sm backdrop-blur-sm"
        >
          {Math.round(shares[0] * 100)}% <span className="text-muted-foreground">│</span> {Math.round(shares[1] * 100)}%
        </span>
      ) : null}
    </div>
  );
}
