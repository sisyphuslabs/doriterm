import { cn, useCommittedRef } from "@doriface/ui";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { setPaneResizing } from "../layout/pane-resizing.ts";
import type { Divider, Rect } from "../layout/rects.ts";
import { hitArea, type LinePosition } from "./line-position.ts";
import { RESIZE_STEP } from "./use-pane-moves.ts";

export interface PaneDividerProps {
  readonly divider: Divider;
  /** The row or column the line splits, whose length a drag is measured against. */
  readonly container: Rect;
  /** Where the line sits and how far a resize can move it, in percent of the container, for assistive tech. */
  readonly position: LinePosition;
  /** Where a drag that moved the line by `delta` puts it: on a stop when one is near. */
  readonly snap: (delta: number) => number;
  /** Shows a drag as it happens; null ends the preview. */
  readonly onPreview: (delta: number | null) => void;
  /** A drag let go of: the preview stays on screen until the write replaces it. */
  readonly onDrop: (delta: number) => void;
  /** One arrow key step, or Home and End. */
  readonly onResize: (delta: number) => void;
  /** A double-click: the two sides share the line's row or column evenly. */
  readonly onEqualize: () => void;
}

/**
 * The line between two panes, a WAI-ARIA window splitter: drag it, or focus it and press the arrow keys along its
 * axis (one step each, Home and End for the ends), as Ghostty's resize keys move it from inside a pane. A double-click
 * puts it halfway between its two sides' outer edges. A drag shows both sides' shares and lands on the stops near it
 * (pane-snap.ts); Alt held moves it freely.
 */
export function PaneDivider(props: PaneDividerProps) {
  const { divider, container, position, snap, onPreview, onDrop, onResize, onEqualize } = props;
  const row = divider.axis === "row";
  const length = row ? container.width : container.height;
  const start = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);
  // A line unmounted mid-drag (its tab closed) ends the drag it held.
  useEffect(() => () => void (start.current !== null && setPaneResizing(false)), []);
  const delta = (event: PointerEvent): number => {
    if (length <= 0 || start.current === null) return 0;
    const moved = ((row ? event.clientX : event.clientY) - start.current) / length;
    return moved === 0 || event.altKey ? moved : snap(moved);
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    start.current = row ? event.clientX : event.clientY;
    setDragging(true);
    setPaneResizing(true);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (start.current !== null) onPreview(delta(event));
  };
  /** Ends the drag: `moved` drops the line there, null puts it back where the drag began. */
  const end = (moved: number | null): void => {
    start.current = null;
    setDragging(false);
    setPaneResizing(false);
    if (moved !== null && moved !== 0) onDrop(moved);
    else onPreview(null);
  };
  const cancel = useCommittedRef(end);
  // Escape during a drag puts the line back, and goes no further: the terminal under the pointer never reads it.
  useEffect(() => {
    if (!dragging) return undefined;
    const onEscape = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== "Escape" || start.current === null) return;
      event.preventDefault();
      event.stopPropagation();
      cancel.current(null);
    };
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, [dragging, cancel]);
  const finish = (event: PointerEvent<HTMLDivElement>, commit: boolean): void => {
    if (start.current !== null) end(commit ? delta(event) : null);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const keys: Readonly<Record<string, number>> = row
      ? { ArrowLeft: -RESIZE_STEP, ArrowRight: RESIZE_STEP, Home: -1, End: 1 }
      : { ArrowUp: -RESIZE_STEP, ArrowDown: RESIZE_STEP, Home: -1, End: 1 };
    const step = keys[event.key];
    if (step === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    onResize(step);
  };
  const area = hitArea(divider);
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation={row ? "vertical" : "horizontal"}
      aria-label={row ? "Resize the panes left and right" : "Resize the panes above and below"}
      aria-valuemin={Math.round(position.min)}
      aria-valuemax={Math.round(position.max)}
      aria-valuenow={Math.round(position.now)}
      data-container={divider.container}
      data-index={divider.index}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => finish(event, true)}
      onPointerCancel={(event) => finish(event, false)}
      onLostPointerCapture={(event) => finish(event, false)}
      onDoubleClick={onEqualize}
      onKeyDown={onKeyDown}
      style={{ left: area.x, top: area.y, width: area.width, height: area.height }}
      className={cn(
        "group absolute z-10 flex touch-none items-center justify-center outline-none",
        row ? "cursor-col-resize" : "cursor-row-resize",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "rounded-full transition-colors duration-(--duration-micro) group-hover:bg-ring group-focus-visible:bg-ring",
          row ? "h-full w-0.5" : "h-0.5 w-full",
          dragging ? "bg-ring" : "bg-transparent",
        )}
      />
      {dragging ? <Shares row={row} position={position} /> : null}
    </div>
  );
}

/** Both sides' shares of the row or column, on the line while it is dragged; the separator's value tells assistive tech. */
function Shares({ row, position }: { readonly row: boolean; readonly position: LinePosition }) {
  const before = Math.round(position.before);
  // From the rounded sum, so an even split never reads 50% and 51%.
  const after = Math.round(position.before + position.after) - before;
  return (
    <span
      aria-hidden
      data-slot="pane-shares"
      className={cn(
        "pointer-events-none absolute flex items-center rounded-sm border border-border bg-popover px-2 py-1 text-xs whitespace-nowrap text-popover-foreground tabular-nums shadow-overlay",
        row ? "gap-2" : "flex-col gap-1",
      )}
    >
      <span>{before}%</span>
      <span className={cn("bg-border", row ? "h-3 w-px" : "h-px w-6")} />
      <span>{after}%</span>
    </span>
  );
}
