import { cn } from "@doriface/ui";
import type { WTerm } from "@wterm/react";
import { ArrowDown } from "lucide-react";
import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  awayFromBottom,
  maxScrollTop,
  type ScrollBox,
  scrollbarGrabAt,
  scrollbarLane,
  scrollbarRowAt,
  scrollbarThumb,
  scrollRows,
  type ScrollTarget,
  scrollTopAtRow,
  scrollTopFor,
} from "./scrollbar.ts";

/** Herdr's thumb and rail: 4 px on a 1 px rail, 2 px in from the edge, in a lane at least 8 px wide. */
const THUMB_WIDTH = 4;
const THUMB_INSET = 2;
const LANE_MIN = 8;
/** Herdr hides the bar below five columns. */
const MIN_COLS = 5;

/** What the overlay draws from: the scroll box, and where the grid sits inside the terminal's padding. */
interface ScrollView {
  readonly box: ScrollBox;
  readonly alt: boolean;
  readonly cols: number;
  readonly padTop: number;
  readonly padBottom: number;
  /** The scrollbar's lane width: from the text's end to the pane's right edge, at least {@link LANE_MIN}. */
  readonly lane: number;
}

const px = (value: string): number => parseFloat(value) || 0;

interface CachedGeometry {
  readonly wt: WTerm;
  readonly cols: number;
  readonly rows: number;
  readonly styleKey: string;
  readonly rowHeight: number;
  readonly padTop: number;
  readonly padBottom: number;
  readonly lane: number;
}

/** Cheap O(1) inline style fingerprint so font-size / adjust-cell-height changes invalidate cached row metrics (#3611). */
function styleKeyOf(element: HTMLElement): string {
  const s = element.style;
  return `${s.getPropertyValue("--term-cell-width")}|${s.getPropertyValue("--term-cell-height")}|${s.fontSize ?? ""}|${s.lineHeight ?? ""}|${element.className ?? ""}`;
}

function readGeometry(wt: WTerm, styleKey: string): CachedGeometry | null {
  const element = wt.element;
  const row = element.querySelector<HTMLElement>(".term-row:not(.term-scrollback-row)");
  const rowHeight = row?.getBoundingClientRect().height ?? 0;
  if (rowHeight <= 0) return null;
  const style = getComputedStyle(element);
  // wterm sets the cell width it lays the grid out with; the text ends `cols` cells past the content box's left.
  const cell = px(element.style.getPropertyValue("--term-cell-width"));
  const textEnd = px(style.borderLeftWidth) + px(style.paddingLeft) + wt.cols * cell;
  const lane =
    cell > 0 ? scrollbarLane(element.offsetWidth, textEnd, LANE_MIN) : Math.max(px(style.paddingRight), LANE_MIN);
  return {
    wt,
    cols: wt.cols,
    rows: wt.rows,
    styleKey,
    rowHeight,
    padTop: px(style.paddingTop),
    padBottom: px(style.paddingBottom),
    lane,
  };
}

function readView(
  wt: WTerm,
  cached: CachedGeometry | null = null,
): { readonly view: ScrollView; readonly geometry: CachedGeometry } | null {
  const bridge = wt.bridge;
  if (bridge === null) return null;
  const styleKey = styleKeyOf(wt.element);
  const geometry =
    cached !== null &&
    cached.wt === wt &&
    cached.cols === wt.cols &&
    cached.rows === wt.rows &&
    cached.styleKey === styleKey
      ? cached
      : readGeometry(wt, styleKey);
  if (geometry === null) return null;
  const element = wt.element;
  return {
    geometry,
    view: {
      box: {
        scrollTop: element.scrollTop,
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
        rowHeight: geometry.rowHeight,
        rows: wt.rows,
        scrollback: bridge.getScrollbackCount(),
      },
      alt: bridge.usingAltScreen(),
      cols: wt.cols,
      padTop: geometry.padTop,
      padBottom: geometry.padBottom,
      lane: geometry.lane,
    },
  };
}

function sameView(a: ScrollView | null, b: ScrollView | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return (
    a.alt === b.alt &&
    a.cols === b.cols &&
    a.padTop === b.padTop &&
    a.padBottom === b.padBottom &&
    a.lane === b.lane &&
    a.box.scrollTop === b.box.scrollTop &&
    a.box.scrollHeight === b.box.scrollHeight &&
    a.box.clientHeight === b.box.clientHeight &&
    a.box.rowHeight === b.box.rowHeight &&
    a.box.rows === b.box.rows &&
    a.box.scrollback === b.box.scrollback
  );
}

/**
 * Puts the view at `top` for the reader (a scroll key, the scrollbar, a find result), through wterm: a bare scrollTop is
 * not the reader's own scroll, and wterm puts a view that follows output back on its end (#3618). Landing on the bottom
 * goes through wterm as the reader reaching it: output written while the view was up and not yet drawn is then drawn
 * following to the new bottom, where a bare scrollTop left the view its rows short of it (#3579).
 */
export function scrollViewTo(wt: WTerm, box: ScrollBox, top: number): void {
  if (top >= maxScrollTop(box)) wt.scrollToBottom();
  else wt.scrollViewTo(top);
}

/** Moves the view to a scroll target (Lines, Pages, Top, Bottom), in whole rows. */
export function scrollTerminal(wt: WTerm, target: ScrollTarget): boolean {
  const measured = readView(wt);
  if (measured === null || measured.view.alt) return false;
  scrollViewTo(wt, measured.view.box, scrollTopFor(measured.view.box, target));
  return true;
}

/**
 * The terminal's scroll state, read again on every scroll, resize and output. `changed` is called after each write, so
 * the bar follows output and the jump button learns of output that arrived while the view was scrolled up. It is read
 * with {@link useScrollState} by what draws it (the bar, the jump button, the find bar), so each read draws those again
 * and nothing else: the terminal's view holds this handle and is not drawn again for output (#2607).
 */
export interface TerminalScroll {
  readonly changed: () => void;
  readonly subscribe: (listener: () => void) => () => void;
  readonly snapshot: () => ScrollState;
}

/** The scroll state as last read; the component that calls this is drawn again at each read. */
export function useScrollState(scroll: TerminalScroll): ScrollState {
  return useSyncExternalStore(scroll.subscribe, scroll.snapshot);
}

export function useTerminalScroll(wt: WTerm | null): TerminalScroll {
  const store = useRef(createTerminalScrollStore());
  const { subscribe, snapshot, read, resized, wrote } = store.current;
  useEffect(() => {
    if (wt === null) return undefined;
    resized(wt);
    const onScroll = (): void => read(wt);
    const resize = new ResizeObserver(() => resized(wt));
    const attrs = typeof MutationObserver === "function" ? new MutationObserver(() => resized(wt)) : null;
    wt.element.addEventListener("scroll", onScroll, { passive: true });
    resize.observe(wt.element);
    attrs?.observe(wt.element, { attributes: true, attributeFilter: ["style", "class"] });
    return () => {
      wt.element.removeEventListener("scroll", onScroll);
      resize.disconnect();
      attrs?.disconnect();
    };
  }, [wt, read, resized]);
  const changed = useCallback(() => {
    if (wt !== null) wrote(wt);
  }, [wt, wrote]);
  return useMemo(() => ({ changed, subscribe, snapshot }), [changed, subscribe, snapshot]);
}

export interface ScrollState {
  readonly view: ScrollView | null;
  /** Output arrived while the view was away from the bottom, and the view has not been back there since. */
  readonly unread: boolean;
}

/**
 * Runs `run` once the next frame has painted, and returns its cancel. A read there finds the page laid out: read in the
 * frame itself, right after the terminal wrote its rows, it laid the page out again for every frame of a scroll (#3180).
 */
function afterNextPaint(run: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const frame = requestAnimationFrame(() => {
    timer = setTimeout(run, 0);
  });
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}

/** One read per frame at most, after it paints: output can arrive many times a frame (#3611). */
export function createTerminalScrollStore(schedule: (run: () => void) => () => void = afterNextPaint) {
  let state: ScrollState = { view: null, unread: false };
  let geometry: CachedGeometry | null = null;
  const listeners = new Set<() => void>();
  let booked: (() => void) | null = null;
  let wroteSince = false;
  const publish = (next: ScrollState): void => {
    if (next.unread === state.unread && sameView(state.view, next.view)) return;
    state = next;
    for (const listener of listeners) listener();
  };
  const measure = (wt: WTerm): void => {
    booked = null;
    const measured = readView(wt, geometry);
    geometry = measured?.geometry ?? null;
    const view = measured?.view ?? null;
    const away = view !== null && !view.alt && awayFromBottom(view.box);
    const unread = away && (state.unread || wroteSince);
    wroteSince = false;
    publish({ view, unread });
  };
  const read = (wt: WTerm): void => {
    booked ??= schedule(() => measure(wt));
  };
  const resized = (wt: WTerm): void => {
    geometry = null;
    read(wt);
  };
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0 || booked === null) return;
        // Nobody is left to draw the read that was booked. The readers come and go with the terminal (a retry mounts
        // a new one under the same view), so the next read books its own frame.
        booked();
        booked = null;
      };
    },
    snapshot: () => state,
    read,
    resized,
    wrote: (wt: WTerm): void => {
      const view = state.view;
      if (view !== null && awayFromBottom(view.box)) wroteSince = true;
      read(wt);
    },
  };
}

const yIn = (event: ReactPointerEvent<HTMLElement>): number =>
  event.clientY - event.currentTarget.getBoundingClientRect().top;

interface OverlayProps {
  readonly wt: WTerm;
  readonly scroll: TerminalScroll;
}

/**
 * Herdr-app's pane scrollbar (`src/terminal.rs`): an overlay in the room past the grid's text, from its last column to
 * the pane's edge (the last 8 px when there is less), over the grid's rows only, so scrollback appearing never resizes the grid or reflows its text. Hidden on the
 * alternate screen, under five columns and when nothing scrolls. The lane is wider than the thumb, for the pointer.
 */
export function TerminalScrollbar({ wt, scroll }: OverlayProps) {
  const { view } = useScrollState(scroll);
  const drag = useRef<{ readonly pointer: number; readonly grab: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  if (view === null || view.alt || view.cols < MIN_COLS) return null;
  const { box } = view;
  const track = box.rows * box.rowHeight;
  const rows = scrollRows(box);
  const thumb = scrollbarThumb(rows, track, box.rowHeight);
  if (thumb === null) return null;
  const lane = view.lane;

  const scrollToThumbTop = (top: number): void => {
    const row = scrollbarRowAt(rows.total, rows.len, track, box.rowHeight, top);
    scrollViewTo(wt, box, scrollTopAtRow(box, row));
  };
  const onPointerDown = (event: ReactPointerEvent<HTMLElement>): void => {
    if (event.button !== 0) return;
    // The terminal keeps its focus and starts no selection under the bar.
    event.preventDefault();
    event.stopPropagation();
    const y = yIn(event);
    const grab = scrollbarGrabAt(thumb.top, thumb.length, y);
    // A press on the track beside the thumb centres the thumb there, then drags from the middle.
    if (y < thumb.top || y >= thumb.top + thumb.length) scrollToThumbTop(y - grab);
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointer: event.pointerId, grab };
    setDragging(true);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLElement>): void => {
    if (drag.current?.pointer !== event.pointerId) return;
    scrollToThumbTop(yIn(event) - drag.current.grab);
  };
  const onPointerEnd = (event: ReactPointerEvent<HTMLElement>): void => {
    if (drag.current?.pointer !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
  };

  return (
    <div
      aria-hidden
      data-terminal-scrollbar
      data-dragging={dragging ? "" : undefined}
      // No layer of its own (will-change): #3645 gave it one so that what the pane paints after the bar is not squashed
      // into the bar's overlap layer, but one forced layer per pane cut the 50-pane render bench's drawn bytes per second
      // by a fifth and held v0.1.48 at its release gate (#3676). Keeping that layer small without a forced one is #3682.
      className="group absolute right-0 touch-none select-none"
      style={{ top: view.padTop, width: lane, height: track }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
    >
      <span
        data-scrollbar-rail
        className="absolute inset-y-0 w-px bg-muted-foreground/35"
        style={{ right: THUMB_INSET + THUMB_WIDTH / 2 - 0.5 }}
      />
      <span
        data-scrollbar-thumb
        className="absolute rounded-full bg-muted-foreground"
        style={{ right: THUMB_INSET, width: THUMB_WIDTH, top: thumb.top, height: thumb.length }}
      />
    </div>
  );
}

/**
 * Back to the live bottom: a round button at the terminal's bottom right while the view is more than a row up, with a
 * dot once output arrived meanwhile. Scrolling to the bottom makes the terminal follow output again (wterm follows
 * whenever a write finds the view at the bottom). On the phone the pane already ends above the key bar.
 */
export function JumpToBottom({ wt, scroll, clearance }: OverlayProps & { readonly clearance?: string }) {
  const { view, unread } = useScrollState(scroll);
  if (view === null || view.alt || !awayFromBottom(view.box)) return null;
  const label = unread ? "Jump to bottom, new output below" : "Jump to bottom";
  return (
    <button
      type="button"
      aria-label={label}
      title="Jump to bottom"
      data-jump-to-bottom
      data-unread={unread ? "" : undefined}
      className={cn(
        "absolute grid size-8 place-items-center rounded-full pointer-coarse:size-11 border border-border bg-popover text-popover-foreground shadow-overlay",
        // It floats over the terminal's text: every state keeps an opaque fill, and pressed lays the tint over it.
        "outline-none hover:bg-raised active:bg-raised active:bg-[linear-gradient(var(--selected),var(--selected))]",
        "focus-visible:outline-2 focus-visible:outline-ring",
        "transition-opacity duration-(--duration-micro) ease-out starting:opacity-0 motion-reduce:transition-none",
      )}
      style={{
        right: view.lane + 8,
        bottom: clearance === undefined ? view.padBottom + 8 : `calc(${view.padBottom + 8}px + ${clearance})`,
      }}
      // The terminal keeps the keyboard: a click here is not a reason to leave it.
      onPointerDown={(event) => event.preventDefault()}
      onClick={(event) => {
        scrollTerminal(wt, { to: "bottom" });
        // Pressed from the keyboard, the button had the focus and is about to go: the terminal takes it back. A tap
        // never took it, so a phone's soft keyboard stays down.
        if (document.activeElement === event.currentTarget) wt.focus();
      }}
    >
      <ArrowDown aria-hidden className="size-4" />
      {unread ? (
        <span data-unread-dot aria-hidden className="absolute top-0.5 right-0.5 size-2 rounded-full bg-primary" />
      ) : null}
    </button>
  );
}
