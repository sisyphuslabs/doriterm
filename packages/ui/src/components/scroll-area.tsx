import { type ReactNode, type Ref, useCallback, useEffect, useRef, useState } from "react";
import { cn } from "../lib/cn.ts";

const MIN_THUMB_PX = 16;
const SCROLL_HIDE_MS = 500;
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const roundPx = (value: number): number => Math.round(value * 100) / 100;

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

interface Edges {
  readonly start: boolean;
  readonly end: boolean;
}

/**
 * Which ends of the viewport hide content, read from two empty marks at the content's start and end: the browser reports
 * a mark leaving or entering view as the list scrolls or changes size, so a scroll reads no layout (#3180). A pixel of
 * slack keeps a fractional offset from leaving a fade at rest. Off, it watches nothing.
 */
function useEdgeMarks(on: boolean): {
  readonly edges: Edges;
  readonly viewport: (node: HTMLDivElement | null) => void;
  readonly start: (node: HTMLDivElement | null) => void;
  readonly end: (node: HTMLDivElement | null) => void;
} {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const [start, setStart] = useState<HTMLDivElement | null>(null);
  const [end, setEnd] = useState<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState<Edges>({ start: false, end: false });
  useEffect(() => {
    if (!on || viewport === null || start === null || end === null) return undefined;
    const hidden = new Map<Element, boolean>([
      [start, false],
      [end, false],
    ]);
    const seen = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) hidden.set(entry.target, !entry.isIntersecting);
        const next = { start: hidden.get(start) ?? false, end: hidden.get(end) ?? false };
        setEdges((was) => (was.start === next.start && was.end === next.end ? was : next));
      },
      { root: viewport, rootMargin: "1px 0px" },
    );
    seen.observe(start);
    seen.observe(end);
    return () => seen.disconnect();
  }, [on, viewport, start, end]);
  return { edges: on ? edges : { start: false, end: false }, viewport: setViewport, start: setStart, end: setEnd };
}

interface DragState {
  readonly pointerId: number;
  readonly startY: number;
  readonly startTop: number;
  readonly snap: string | null;
}

function setCapture(el: HTMLElement, id: number, on: boolean): void {
  try {
    if (on) el.setPointerCapture(id);
    else if (el.hasPointerCapture(id)) el.releasePointerCapture(id);
  } catch {
    // Synthetic events or released pointers need no capture cleanup.
  }
}

function restoreSnap(vp: HTMLDivElement, snap: string | null): void {
  if (snap === null) return;
  if (snap === "") vp.style.removeProperty("scroll-snap-type");
  else vp.style.scrollSnapType = snap;
}

function attachBehavior(root: HTMLDivElement, vp: HTMLDivElement, track: HTMLDivElement, thumb: HTMLDivElement) {
  let hovering = false;
  let scrolling = false;
  let canScroll = false;
  let visible = false;
  let thumbH = -1;
  let thumbY = -1;
  let padTop = -1;
  let padBottom = -1;
  let rafId: number | null = null;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  let drag: DragState | null = null;
  const ac = new AbortController();
  const { signal } = ac;
  const on = <K extends keyof HTMLElementEventMap>(
    el: HTMLElement,
    type: K,
    fn: (ev: HTMLElementEventMap[K]) => void,
  ): void => el.addEventListener(type, fn, { signal });

  const readPadding = (): void => {
    const s = getComputedStyle(track);
    padTop = Number.parseFloat(s.paddingTop) || 0;
    padBottom = Number.parseFloat(s.paddingBottom) || 0;
  };
  const syncTabIndex = (next: boolean): void => {
    if (next === canScroll) return;
    canScroll = next;
    if (next) vp.tabIndex = 0;
    else vp.removeAttribute("tabindex");
  };
  const readMetrics = () => {
    if (padTop < 0) readPadding();
    const { clientHeight, scrollHeight } = vp;
    const maxScroll = Math.max(0, scrollHeight - clientHeight);
    const trackHeight = Math.max(0, (track.clientHeight > 0 ? track.clientHeight : clientHeight) - padTop - padBottom);
    if (maxScroll <= 0 || trackHeight <= 0) return null;
    const baseH = Math.min(trackHeight, Math.max(MIN_THUMB_PX, (trackHeight * clientHeight) / scrollHeight));
    return { scrollHeight, maxScroll, trackHeight, baseH, maxOffset: Math.max(0, trackHeight - baseH) };
  };
  const commit = (): void => {
    const m = readMetrics();
    const nextVisible = m !== null && (hovering || scrolling || drag !== null);
    syncTabIndex(m !== null);
    if (nextVisible !== visible) {
      visible = nextVisible;
      track.toggleAttribute("data-visible", nextVisible);
    }
    if (!nextVisible || m === null) return;
    const top = vp.scrollTop;
    const clamped = clamp(top, 0, m.maxScroll);
    const over = top - clamped;
    const rawH =
      over === 0 ? m.baseH : Math.max(MIN_THUMB_PX, (m.baseH * m.scrollHeight) / (m.scrollHeight + Math.abs(over)));
    const nextH = roundPx(rawH);
    const pos = (clamped / m.maxScroll) * m.maxOffset + (over > 0 ? m.baseH - rawH : 0);
    const nextY = roundPx(clamp(pos, 0, Math.max(0, m.trackHeight - nextH)));
    if (nextH !== thumbH) {
      thumbH = nextH;
      thumb.style.height = `${nextH}px`;
    }
    if (nextY !== thumbY) {
      thumbY = nextY;
      thumb.style.transform = `translate3d(0, ${nextY}px, 0)`;
    }
  };
  const schedule = (): void => {
    rafId ??= requestAnimationFrame(() => {
      rafId = null;
      commit();
    });
  };
  const setHover = (next: boolean): void => {
    if (next === hovering) return;
    hovering = next;
    schedule();
  };
  const beginDrag = (pointerId: number, clientY: number): void => {
    const snapType = getComputedStyle(vp).scrollSnapType;
    const snap = snapType !== "" && snapType !== "none" ? vp.style.scrollSnapType : null;
    if (snap !== null) vp.style.scrollSnapType = "none";
    drag = { pointerId, startY: clientY, startTop: vp.scrollTop, snap };
    setCapture(track, pointerId, true);
    schedule();
  };
  const endDrag = (pointerId?: number): void => {
    if (drag === null || (pointerId !== undefined && drag.pointerId !== pointerId)) return;
    const done = drag;
    drag = null;
    restoreSnap(vp, done.snap);
    setCapture(track, done.pointerId, false);
    schedule();
  };

  const ro =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(() => {
          padTop = -1;
          syncTabIndex(vp.scrollHeight > vp.clientHeight);
          if (hovering || scrolling || drag !== null || visible) schedule();
        });
  const observe = (): void => {
    if (ro === null) return;
    ro.disconnect();
    ro.observe(vp);
    for (const child of vp.children) ro.observe(child);
  };
  const mo = ro && typeof MutationObserver !== "undefined" ? new MutationObserver(observe) : null;
  observe();
  mo?.observe(vp, { childList: true });

  const onScroll = (): void => {
    scrolling = true;
    if (hideTimer !== null) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      hideTimer = null;
      scrolling = false;
      schedule();
    }, SCROLL_HIDE_MS);
    schedule();
  };
  const onWheel = (e: WheelEvent): void => {
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * vp.clientHeight : e.deltaY;
    if (e.ctrlKey || dy === 0) return;
    const max = vp.scrollHeight - vp.clientHeight;
    if (max <= 0 || (vp.scrollTop <= 0 && dy < 0) || (vp.scrollTop >= max && dy > 0)) return;
    e.preventDefault();
    vp.scrollTop = clamp(vp.scrollTop + dy, 0, max);
  };
  vp.addEventListener("scroll", onScroll, { passive: true, signal });
  track.addEventListener("wheel", onWheel, { passive: false, signal });
  for (const t of ["pointerenter", "pointermove"] as const) {
    root.addEventListener(t, (e) => setHover(e.pointerType !== "touch"), { passive: true, signal });
  }
  root.addEventListener("pointerleave", () => setHover(false), { passive: true, signal });
  on(track, "mousedown", (e) => e.preventDefault());
  on(track, "pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.target !== track) return beginDrag(e.pointerId, e.clientY);
    const m = readMetrics();
    if (m === null || m.maxOffset <= 0) return;
    const y = clamp(e.clientY - track.getBoundingClientRect().top - padTop - m.baseH / 2, 0, m.maxOffset);
    vp.scrollTop = (y / m.maxOffset) * m.maxScroll;
    beginDrag(e.pointerId, e.clientY);
  });
  on(track, "pointermove", (e) => {
    if (drag === null || e.pointerId !== drag.pointerId) return;
    if ((e.buttons & 1) === 0) return endDrag(e.pointerId);
    const m = readMetrics();
    if (m === null || m.maxOffset <= 0) return;
    vp.scrollTop = clamp(drag.startTop + ((e.clientY - drag.startY) / m.maxOffset) * m.maxScroll, 0, m.maxScroll);
    e.preventDefault();
    schedule();
  });
  for (const t of ["pointerup", "pointercancel", "lostpointercapture"] as const)
    on(track, t, (e) => endDrag(e.pointerId));

  return () => {
    ac.abort();
    mo?.disconnect();
    ro?.disconnect();
    if (rafId !== null) cancelAnimationFrame(rafId);
    if (hideTimer !== null) clearTimeout(hideTimer);
    restoreSnap(vp, drag?.snap ?? null);
  };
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
        className="pointer-events-none absolute inset-y-0 end-0 flex w-2 touch-none justify-center p-0.5 opacity-0 invisible transition-[opacity,visibility] duration-(--duration-color) ease-out select-none data-visible:pointer-events-auto data-visible:visible data-visible:opacity-100"
      >
        <div ref={thumbRef} className="w-full self-start rounded-full bg-input" />
      </div>
    </div>
  );
}
