import { cn } from "@doriface/ui";
import { type PointerEvent, type ReactNode, type RefObject, useRef, useState } from "react";
import type { Metrics } from "./scroll-metrics.ts";

/** Scrolls `view` so that the thumb's middle is under the pointer on `track`. */
function scrollTo(view: HTMLDivElement, track: HTMLDivElement, clientY: number): void {
  const rect = track.getBoundingClientRect();
  if (rect.height <= 0) return;
  const ratio = Math.min(Math.max((clientY - rect.top) / rect.height, 0), 1);
  const thumbFraction = view.scrollHeight <= 0 ? 1 : view.clientHeight / view.scrollHeight;
  const span = 1 - thumbFraction;
  const position = span <= 0 ? 0 : (ratio - thumbFraction / 2) / span;
  view.scrollTop = Math.min(Math.max(position, 0), 1) * (view.scrollHeight - view.clientHeight);
}

/** The bar beside content that is taller than its view. */
export function ScrollBar({
  viewRef,
  metrics,
  shown,
  hover,
}: {
  readonly viewRef: RefObject<HTMLDivElement | null>;
  readonly metrics: Metrics;
  /** Shown also while nobody drags it. */
  readonly shown: boolean;
  readonly hover: boolean;
}): ReactNode {
  const heldBy = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);

  const begin = (event: PointerEvent<HTMLDivElement>): void => {
    const view = viewRef.current;
    if (event.button !== 0 || view === null) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    heldBy.current = event.pointerId;
    setDragging(true);
    scrollTo(view, event.currentTarget, event.clientY);
  };
  const move = (event: PointerEvent<HTMLDivElement>): void => {
    if (heldBy.current !== event.pointerId || viewRef.current === null) return;
    scrollTo(viewRef.current, event.currentTarget, event.clientY);
  };
  const end = (event: PointerEvent<HTMLDivElement>): void => {
    if (heldBy.current !== event.pointerId) return;
    heldBy.current = null;
    setDragging(false);
  };

  const visible = shown || dragging;
  const thumbHeight = Math.max((metrics.viewH / metrics.contentH) * 100, 6);
  const thumbTop = Math.min(Math.max((metrics.top / metrics.contentH) * 100, 0), Math.max(0, 100 - thumbHeight));
  return (
    <div
      aria-hidden="true"
      onPointerDown={begin}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      className={cn(
        "absolute inset-y-0 right-0 z-10 w-3 touch-none",
        visible ? "cursor-pointer" : "pointer-events-none",
      )}
    >
      <div
        className={cn(
          "absolute right-0.5 rounded-full bg-muted-foreground/40 transition-[width,opacity,background-color] duration-150 motion-reduce:transition-none",
          visible ? "opacity-100" : "opacity-0",
          hover || dragging ? "w-2 bg-muted-foreground/60" : "w-1.5",
        )}
        style={{ top: `${thumbTop}%`, height: `${thumbHeight}%` }}
      />
    </div>
  );
}
