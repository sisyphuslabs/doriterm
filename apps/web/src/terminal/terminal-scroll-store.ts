import type { WTerm } from "@wterm/react";
import { ptyFitScaleOf, shownCellWidth } from "./pty-fit-scale.ts";
import {
  awayFromBottom,
  maxScrollTop,
  type ScrollBox,
  scrollbarLane,
  type ScrollTarget,
  scrollTopFor,
} from "./scrollbar.ts";

const LANE_MIN = 8;

/** What the overlay draws from: the scroll box, and where the grid sits inside the terminal's padding. */
interface ScrollView {
  readonly box: ScrollBox;
  readonly alt: boolean;
  readonly cols: number;
  readonly padTop: number;
  readonly padBottom: number;
  /**
   * The scrollbar's lane width: the pane's room right of the scroller where the pane holds one (the desktop's pane grid,
   * #3682); elsewhere from the text's end to the scroller's right edge, at least {@link LANE_MIN}.
   */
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
  return `${s.getPropertyValue("--term-cell-width")}|${s.getPropertyValue("--term-cell-height")}|${s.fontSize ?? ""}|${s.lineHeight ?? ""}|${element.className ?? ""}|${ptyFitScaleOf(element)}`;
}

function readGeometry(wt: WTerm, styleKey: string): CachedGeometry | null {
  const element = wt.element;
  const row = element.querySelector<HTMLElement>(".term-row:not(.term-scrollback-row)");
  const rowHeight = row?.getBoundingClientRect().height ?? 0;
  if (rowHeight <= 0) return null;
  const style = getComputedStyle(element);
  // In the desktop's pane grid the pane holds the room right of the scroller (styles.css): the bar is drawn there, not
  // over the scroller, which is painted above it. Elsewhere the bar is drawn over the scroller's right padding, from
  // where the text ends: wterm sets the cell width it lays the grid out with, and the text ends `cols` cells past the
  // content box's left.
  const gutter = (element.parentElement?.clientWidth ?? 0) - element.offsetLeft - element.offsetWidth;
  const cell = shownCellWidth(element) || 0;
  const textEnd = px(style.borderLeftWidth) + px(style.paddingLeft) + wt.cols * cell;
  const lane =
    gutter > 0
      ? gutter
      : cell > 0
        ? scrollbarLane(element.offsetWidth, textEnd, LANE_MIN)
        : Math.max(px(style.paddingRight), LANE_MIN);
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
      // `scroll` events are delivered asynchronously by the browser. Output can be written in the same turn after the
      // reader has moved the viewport, before the scheduled read has published that move. Read the live box here rather
      // than relying on the previous snapshot, otherwise the first output batch loses the unread mark (and the overlay
      // briefly renders the wrong follow-bottom state while the next frame catches up).
      const view = readView(wt, geometry)?.view ?? state.view;
      if (view !== null && awayFromBottom(view.box)) wroteSince = true;
      read(wt);
    },
  };
}
