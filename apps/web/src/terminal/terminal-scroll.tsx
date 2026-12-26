import type { WTerm } from "@wterm/react";
import { JumpButton } from "./jump-button.tsx";
import { createTerminalScrollStore, scrollTerminal, scrollViewTo, type ScrollState } from "./terminal-scroll-store.ts";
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
  scrollbarGrabAt,
  scrollbarRowAt,
  scrollbarThumb,
  scrollRows,
  scrollTopAtRow,
} from "./scrollbar.ts";

/** Herdr's thumb and rail: 4 px on a 1 px rail, 2 px in from the edge, in a lane at least 8 px wide. */
const THUMB_WIDTH = 4;
const THUMB_INSET = 2;
/** Herdr hides the bar below five columns. */
const MIN_COLS = 5;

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
  const [store] = useState(() => createTerminalScrollStore());
  const { subscribe, snapshot, read, resized, wrote } = store;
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

const yIn = (event: ReactPointerEvent<HTMLElement>): number =>
  event.clientY - event.currentTarget.getBoundingClientRect().top;

interface OverlayProps {
  readonly wt: WTerm;
  readonly scroll: TerminalScroll;
}

/**
 * Herdr-app's pane scrollbar (`src/terminal.rs`), over the grid's rows only, so scrollback appearing never resizes the
 * grid or reflows its text: in the desktop's pane grid, in the pane's room right of the scroller (the terminal's 12 px
 * right padding, moved to the pane); elsewhere over the room past the grid's text, the last 8 px when there is less. Hidden on the alternate screen, under five columns and when nothing scrolls. The lane is wider than the
 * thumb, for the pointer.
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
      // No layer of its own (will-change): one forced layer per pane cut the 50-pane render bench's drawn bytes per second
      // by a fifth (#3676). In the desktop's pane grid none is needed: the bar is drawn in the pane's room right of the
      // scroller, and the scrollers are painted after the panes' other content (styles.css), so it overlaps no composited
      // layer drawn before it and is painted with the page (#3682).
      className="group absolute right-0 touch-none"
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
  return (
    <JumpButton
      unread={unread}
      style={{
        right: view.lane + 8,
        bottom: clearance === undefined ? view.padBottom + 8 : `calc(${view.padBottom + 8}px + ${clearance})`,
      }}
      onJump={() => scrollTerminal(wt, { to: "bottom" })}
      refocus={() => wt.focus()}
    />
  );
}
