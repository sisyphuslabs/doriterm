import { MOTION, reducedMotion as reduced } from "@doriface/ui";
import { useLayoutEffect, useRef, type RefObject } from "react";
import { isPaneResizing } from "../layout/pane-resizing.ts";
import type { Direction } from "../layout/neighbor.ts";
import type { Rect } from "../layout/rects.ts";
import { lastPointerKind } from "../layout/pointer-kind.ts";
import { layoutMotion, layoutMoveStarted } from "./layout-motion.ts";
import { motionsOf } from "./motion-target.ts";
import type { Bump } from "./use-pane-moves.ts";

/**
 * DESIGN.md section 6: splits, closes, zooms and pane moves animate (`layoutMotion`: 240 ms `--ease-standard` on touch,
 * 200 ms `--ease-layout` on desktop); a focus nudge stays 120 ms on `--ease-out` on every pointer.
 */
const NUDGE: Readonly<Record<Direction, string>> = {
  left: "translateX(-4px)",
  right: "translateX(4px)",
  up: "translateY(-4px)",
  down: "translateY(4px)",
};

export interface PaneMotion {
  readonly rect: Rect;
  /** The box all panes are laid out in: when it changes (a window resize) panes take their place without motion. */
  readonly frame: string;
  /** How the pane arrived: grown out of the pane it split (`row`: from the left edge, `column`: from the top), or null. */
  readonly grow: "row" | "column" | null;
  readonly bump: Bump | null;
  /**
   * Whether the pane's tab is the one in view. Every tab stays mounted, hidden: a hidden tab's layout changes (its zoom
   * is let go while it is left, a background split) move nothing, and a tab shown again shows its panes where they are.
   */
  readonly tabShown: boolean;
  /**
   * The pane's terminal follows its box through a move (a local terminal, grid-hold.ts): a move sizes the box every frame
   * instead of clipping it, so the grid reflows as the pane goes. Read as each move starts.
   */
  readonly follows: boolean;
}

interface Size {
  readonly width: number;
  readonly height: number;
}

/** A box of `box`'s size clipped to `width` x `height` from its top left, as `clip-path` keyframes take it. */
const clipTo = (box: Size, width: number, height: number): string =>
  `inset(0px ${Math.max(0, box.width - width)}px ${Math.max(0, box.height - height)}px 0px round 8px)`;
const UNCLIPPED = "inset(0px 0px 0px 0px round 8px)";

/** The right and bottom of a computed `inset()` clip (one to four lengths, as CSS shortens them), in px. */
function clippedBy(clip: string): { readonly right: number; readonly bottom: number } {
  const lengths =
    /inset\(([^)]*?)(?:\s+round\b[^)]*)?\)/.exec(clip)?.[1]?.trim().split(/\s+/).map(Number.parseFloat) ?? [];
  const [top = 0, right = top, bottom = top] = lengths;
  return { right, bottom };
}

const px = (value: string): number => Number.parseFloat(value) || 0;

/**
 * Where a pane laid out at `laidOut` is drawn now by the move still playing on it: its translate from the computed
 * transform, and its size from what its clip leaves showing of `box` (the box held for the move, or its laid-out one),
 * or, for a move that sizes the box itself (`box` null), the size that move has it at. A second command starts from this
 * box, not from the last layout's, so the pane never jumps to the old move's end or back to its start.
 */
function drawnBox(element: HTMLElement, laidOut: Rect, box: Size | null): Rect {
  const style = getComputedStyle(element);
  const { m41, m42 } = new DOMMatrixReadOnly(style.transform);
  const at = { x: laidOut.x + m41, y: laidOut.y + m42 };
  if (box === null) return { ...at, width: px(style.width), height: px(style.height) };
  const { right, bottom } = clippedBy(style.clipPath);
  return { ...at, width: box.width - right, height: box.height - bottom };
}

/** Sizes the pane's box: `held` for a move that shrinks it (it clips down instead), else its laid-out size again. */
function sizeBox(element: HTMLElement, held: Size | null, laidOut: Size): void {
  const { width, height } = held ?? laidOut;
  element.style.width = `${width}px`;
  element.style.height = `${height}px`;
}

/**
 * Moves a pane to its new rectangle (FLIP) with `translate` for its place and `clip-path` for its size: the box takes
 * its final size at once, or for a pane that shrinks keeps the larger size it is drawn at until the move lands (one
 * layout as it starts and one as it ends, none between), and the drawing slides and opens or closes from where it was. No `scale`: the terminal measures its cell
 * with getBoundingClientRect, which a transform's scale would distort while its ResizeObserver reads the new size
 * (@wterm/dom 0.6.1 `_measureCharSize`), leaving every row drawn at the wrong cell width. A pane whose terminal follows
 * its box (`follows`) has the move size its box instead, from the size it is drawn at to the new one, so the grid
 * reflows every frame of the move; any other terminal keeps its grid for as long as any pane moves and reflows once at
 * the end. Each sends its program one size once no pane moves (`layoutMoveStarted`, grid-hold.ts). A command during a move
 * retargets it from where the pane is drawn (motion-target.ts). A window resize and a divider drag (the pane follows the
 * pointer) play no motion, and under reduced motion nothing travels. A pane a zoom showed again fades in. A key that
 * cannot move focus nudges the focused pane toward that edge on every pointer.
 */
export function usePaneMotion(
  ref: RefObject<HTMLElement | null>,
  { rect: placed, frame, grow, bump, tabShown, follows }: PaneMotion,
): void {
  const last = useRef<Rect | null>(null);
  const lastShown = useRef(tabShown);
  /** The size a shrinking move holds the pane's box at, until it lands. */
  const held = useRef<Size | null>(null);
  /** The move playing sizes the box itself (`follows`), rather than clipping it. */
  const sized = useRef(false);
  const followsNow = useRef(follows);
  followsNow.current = follows;
  const lastFrame = useRef(frame);
  const bumped = useRef(bump?.seq ?? 0);
  // Keyed on the rectangle's numbers, not the object a layout makes on every render: every pane of every tab is mounted,
  // and a render that moved no pane must not run this for each of them (#2086).
  const { x, y, width, height } = placed;
  useLayoutEffect(() => {
    const rect = { x, y, width, height };
    const element = ref.current;
    const before = last.current;
    const resized = lastFrame.current !== frame;
    const appeared = tabShown && !lastShown.current;
    last.current = rect;
    lastFrame.current = frame;
    lastShown.current = tabShown;
    if (element === null) return;
    const moves = motionsOf(element);
    const release = (): void => {
      sized.current = false;
      if (held.current === null) return;
      held.current = null;
      sizeBox(element, null, rect);
    };
    // A layout that plays no motion puts the pane where it is laid out at once, even mid-move: a pane hidden by a zoom, a
    // window resize, a divider drag (the pane follows the pointer), and a tab not in view or just brought into view.
    if (rect.width === 0 || rect.height === 0 || resized || isPaneResizing() || !tabShown || appeared) {
      moves.stop();
      release();
      return;
    }
    const timing = layoutMotion(lastPointerKind(), (query) => matchMedia(query).matches);
    // Under reduced motion nothing travels: a new pane cross-fades in, any other change lands at once.
    if (reduced()) {
      moves.stop();
      release();
      if (before === null && grow !== null) moves.play(element.animate([{ opacity: 0 }, { opacity: 1 }], timing));
      return;
    }
    const play = (keyframes: Keyframe[], fill: FillMode = "none"): Animation => {
      const move = moves.play(element.animate(keyframes, { ...timing, fill }));
      layoutMoveStarted(move);
      return move;
    };
    if (before === null) {
      if (grow === null) return;
      const from = grow === "row" ? clipTo(rect, 0, rect.height) : clipTo(rect, rect.width, 0);
      play([
        { clipPath: from, opacity: 0.4 },
        { clipPath: UNCLIPPED, opacity: 1 },
      ]);
      return;
    }
    if (before.width === 0 || before.height === 0) {
      play([{ opacity: 0 }, { opacity: 1 }]);
      return;
    }
    const from = moves.moving ? drawnBox(element, before, sized.current ? null : (held.current ?? before)) : before;
    const [dx, dy] = [from.x - rect.x, from.y - rect.y];
    const [dw, dh] = [from.width - rect.width, from.height - rect.height];
    const generation = moves.retarget();
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(dw) < 0.5 && Math.abs(dh) < 0.5) {
      moves.rest();
      release();
      return;
    }
    if (followsNow.current) {
      release();
      sized.current = true;
      play([
        { transform: `translate(${dx}px, ${dy}px)`, width: `${from.width}px`, height: `${from.height}px` },
        { transform: "none", width: `${rect.width}px`, height: `${rect.height}px` },
      ]);
      return;
    }
    sized.current = false;
    const box = { width: Math.max(from.width, rect.width), height: Math.max(from.height, rect.height) };
    held.current = box.width > rect.width + 0.5 || box.height > rect.height + 0.5 ? box : null;
    sizeBox(element, held.current, rect);
    // A move that holds the box keeps its last clip until the box is given back, so no frame paints the held box whole.
    const move = play(
      [
        { transform: `translate(${dx}px, ${dy}px)`, clipPath: clipTo(box, from.width, from.height) },
        { transform: "none", clipPath: clipTo(box, rect.width, rect.height) },
      ],
      held.current === null ? "none" : "forwards",
    );
    if (held.current !== null)
      moves.whenDone(generation, [move], () => {
        release();
        moves.stop();
      });
  }, [ref, x, y, width, height, frame, grow, tabShown]);
  // A pane that goes mid-move (its tab closed) ends its move at once: the terminals' grid hold does not wait on it.
  useLayoutEffect(() => {
    const element = ref.current;
    return () => {
      if (element !== null) motionsOf(element).stop();
    };
  }, [ref]);
  useLayoutEffect(() => {
    const element = ref.current;
    if (bump === null || bump.seq === bumped.current || element === null) return;
    bumped.current = bump.seq;
    const keyframes = reduced()
      ? [{ opacity: 1 }, { opacity: 0.7 }, { opacity: 1 }]
      : [{ transform: "none" }, { transform: NUDGE[bump.direction] }, { transform: "none" }];
    element.animate(keyframes, MOTION.nudge);
  }, [ref, bump]);
}
