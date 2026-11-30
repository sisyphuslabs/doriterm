import { cn } from "@doriface/ui";
import type { WTerm } from "@wterm/react";
import { ArrowDown } from "lucide-react";
import { type PointerEvent as ReactPointerEvent, useRef, useState } from "react";
import {
  awayFromBottom,
  scrollbarGrabAt,
  scrollbarRowAt,
  scrollbarThumb,
  scrollRows,
  scrollTopAtRow,
} from "./scrollbar.ts";
import { scrollTerminal, type TerminalScroll, useScrollState } from "./terminal-scroll-state.ts";

/** Herdr's thumb and rail: 4 px on a 1 px rail, 2 px in from the edge. */
const THUMB_WIDTH = 4;
const THUMB_INSET = 2;
/** Herdr hides the bar below five columns. */
const MIN_COLS = 5;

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
    wt.element.scrollTop = scrollTopAtRow(box, row);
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
        "outline-none hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring",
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
