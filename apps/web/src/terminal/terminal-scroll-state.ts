import type { WTerm } from "@wterm/react";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { awayFromBottom, type ScrollBox, scrollbarLane, type ScrollTarget, scrollTopFor } from "./scrollbar.ts";

/** The narrowest lane the bar is drawn in, past the grid's text. */
const LANE_MIN = 8;

/** What the overlay draws from: the scroll box, and where the grid sits inside the terminal's padding. */
export interface ScrollView {
  readonly box: ScrollBox;
  readonly alt: boolean;
  readonly cols: number;
  readonly padTop: number;
  readonly padBottom: number;
  /** The scrollbar's lane width: from the text's end to the pane's right edge, at least {@link LANE_MIN}. */
  readonly lane: number;
}

const px = (value: string): number => parseFloat(value) || 0;

function readView(wt: WTerm): ScrollView | null {
  const element = wt.element;
  const bridge = wt.bridge;
  const row = element.querySelector<HTMLElement>(".term-row:not(.term-scrollback-row)");
  const rowHeight = row?.getBoundingClientRect().height ?? 0;
  if (bridge === null || rowHeight <= 0) return null;
  const style = getComputedStyle(element);
  // wterm sets the cell width it lays the grid out with; the text ends `cols` cells past the content box's left.
  const cell = px(element.style.getPropertyValue("--term-cell-width"));
  const textEnd = px(style.borderLeftWidth) + px(style.paddingLeft) + wt.cols * cell;
  const lane =
    cell > 0 ? scrollbarLane(element.offsetWidth, textEnd, LANE_MIN) : Math.max(px(style.paddingRight), LANE_MIN);
  return {
    box: {
      scrollTop: element.scrollTop,
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
      rowHeight,
      rows: wt.rows,
      scrollback: bridge.getScrollbackCount(),
    },
    alt: bridge.usingAltScreen(),
    cols: wt.cols,
    padTop: px(style.paddingTop),
    padBottom: px(style.paddingBottom),
    lane,
  };
}

/** Moves the view to a scroll target (Lines, Pages, Top, Bottom), in whole rows. */
export function scrollTerminal(wt: WTerm, target: ScrollTarget): boolean {
  const view = readView(wt);
  if (view === null || view.alt) return false;
  wt.element.scrollTop = scrollTopFor(view.box, target);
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
  const store = useRef(createStore());
  const { subscribe, snapshot, read, scrolled, wrote } = store.current;
  useEffect(() => {
    if (wt === null) return undefined;
    read(wt);
    const onScroll = (): void => scrolled(wt);
    const resize = new ResizeObserver(() => read(wt));
    wt.element.addEventListener("scroll", onScroll, { passive: true });
    resize.observe(wt.element);
    return () => {
      wt.element.removeEventListener("scroll", onScroll);
      resize.disconnect();
    };
  }, [wt, read, scrolled]);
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
 * One frame per change at most: output can arrive many times a frame. A scroll moves only the offset: it is read in the
 * scroll event, where the page's layout is still current, and the rest of the view is kept from the last full read. Read
 * whole in the frame, after the terminal has drawn its rows for the new offset, the view laid the page out once per
 * frame of a touch scroll. Output, a resize and the first read measure it all again.
 */
function createStore() {
  let state: ScrollState = { view: null, unread: false };
  const listeners = new Set<() => void>();
  let frame = 0;
  let wroteSince = false;
  let whole = true;
  let top = 0;
  const publish = (next: ScrollState): void => {
    state = next;
    for (const listener of listeners) listener();
  };
  const measure = (wt: WTerm): void => {
    frame = 0;
    const kept = state.view;
    const view = whole || kept === null ? readView(wt) : { ...kept, box: { ...kept.box, scrollTop: top } };
    whole = false;
    const away = view !== null && !view.alt && awayFromBottom(view.box);
    const unread = away && (state.unread || wroteSince);
    wroteSince = false;
    publish({ view, unread });
  };
  const book = (wt: WTerm): void => {
    if (frame === 0) frame = requestAnimationFrame(() => measure(wt));
  };
  const read = (wt: WTerm): void => {
    whole = true;
    book(wt);
  };
  const scrolled = (wt: WTerm): void => {
    top = wt.element.scrollTop;
    book(wt);
  };
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0 || frame === 0) return;
        // Nobody is left to draw the read that was booked. The readers come and go with the terminal (a retry mounts
        // a new one under the same view), so the next read books its own frame.
        cancelAnimationFrame(frame);
        frame = 0;
      };
    },
    snapshot: () => state,
    read,
    scrolled,
    wrote: (wt: WTerm): void => {
      const view = state.view;
      if (view !== null && awayFromBottom(view.box)) wroteSince = true;
      read(wt);
    },
  };
}
