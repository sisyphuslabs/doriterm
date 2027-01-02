import { type ReactNode, type Ref, useCallback, useEffect, useRef } from "react";
import { cn } from "../lib/cn.ts";
import { useEdgeMarks } from "./scroll-edges.ts";
import { attachBehavior } from "./scroll-behavior.ts";

/** The tab strip's edge fades (tab-bar.tsx), turned upright: an edge fades only while content sits past it. */
const EDGE_FADES = cn(
  "data-overflow-start:[mask-image:linear-gradient(to_bottom,transparent,black_24px)]",
  "data-overflow-end:[mask-image:linear-gradient(to_bottom,black_calc(100%-24px),transparent)]",
  "data-overflow-start:data-overflow-end:[mask-image:linear-gradient(to_bottom,transparent,black_24px,black_calc(100%-24px),transparent)]",
);

export interface ScrollAreaProps {
  readonly children: ReactNode;
  readonly className?: string;
  readonly viewportClassName?: string;
  /** Marks this as the region's one scroll owner, for layout checks. */
  readonly slot?: string;
  /** The element that scrolls, for a screen that keeps its offset across a remount. */
  readonly viewportRef?: Ref<HTMLDivElement>;
  /**
   * Fades the top or bottom edge while content is hidden past it. With the scrollbar hidden at rest, a row cut by the
   * edge otherwise reads as clipped rather than as more to scroll to (doriterm#3564 review).
   */
  readonly fadeEdges?: boolean;
}

/**
 * An overlay scrollbar that appears while hovering or scrolling; content never loses a gutter to it. The viewport
 * scrolls only vertically, and as `auto` rather than Base UI's inline `scroll` (#343), without style or attribute writes.
 */
export function ScrollArea({
  children,
  className,
  viewportClassName,
  slot,
  viewportRef,
  fadeEdges = false,
}: ScrollAreaProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const vpRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const marks = useEdgeMarks(fadeEdges);

  const attachViewport = useCallback(
    (node: HTMLDivElement | null) => {
      vpRef.current = node;
      marks.viewport(node);
      if (typeof viewportRef === "function") return viewportRef(node);
      if (viewportRef !== undefined && viewportRef !== null) viewportRef.current = node;
      return undefined;
    },
    [viewportRef, marks.viewport],
  );

  useEffect(() => {
    const [root, vp, track, thumb] = [rootRef.current, vpRef.current, trackRef.current, thumbRef.current];
    if (root === null || vp === null || track === null || thumb === null) return undefined;
    return attachBehavior(root, vp, track, thumb);
  }, []);

  return (
    <div ref={rootRef} className={cn("relative min-h-0 overflow-hidden", className)}>
      <div
        ref={attachViewport}
        data-slot={slot}
        data-scroll-viewport=""
        data-overflow-start={marks.edges.start ? "" : undefined}
        data-overflow-end={marks.edges.end ? "" : undefined}
        className={cn(
          "size-full overflow-x-hidden overflow-y-auto overscroll-contain outline-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
          fadeEdges && EDGE_FADES,
          viewportClassName,
        )}
      >
        {fadeEdges ? <div ref={marks.start} aria-hidden="true" className="h-0" /> : null}
        {children}
        {fadeEdges ? <div ref={marks.end} aria-hidden="true" className="h-0" /> : null}
      </div>
      {/* Hidden, not only transparent, at rest: a transparent track over the composited viewport is still composited for
          the overlap, and what the page paints after it was squashed into one layer as large as the window. Visibility
          changes with the fade, at its start when shown and at its end when hidden, so the fade looks as before. */}
      <div
        ref={trackRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 end-0 flex w-2 touch-none justify-center p-0.5 opacity-0 invisible transition-[opacity,visibility] duration-(--duration-color) ease-out data-visible:pointer-events-auto data-visible:visible data-visible:opacity-100"
      >
        <div ref={thumbRef} className="w-full self-start rounded-full bg-input" />
      </div>
    </div>
  );
}
