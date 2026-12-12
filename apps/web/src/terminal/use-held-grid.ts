import type { WTerm } from "@wterm/react";
import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";

/** wterm's colour index for the terminal's own colours, and its reverse-video flag, as its renderer reads a cell. */
const DEFAULT_COLOR = 256;
const REVERSE = 0x20;

/**
 * Whether the program drew anything on a row: a glyph, or a cell that paints a background (a bar of coloured spaces, a
 * reverse-video block), which shows as much as text does.
 */
function drawnRow(core: Pick<NonNullable<WTerm["bridge"]>, "getCell">, row: number, cols: number): boolean {
  for (let col = 0; col < cols; col += 1) {
    const cell = core.getCell(row, col);
    if (cell.char !== 0 && cell.char !== 32) return true;
    if (cell.bg !== DEFAULT_COLOR || cell.bgRgb !== undefined || (cell.flags & REVERSE) !== 0) return true;
  }
  return false;
}

/**
 * Keeps the grid at its size while `below` (the answer to a waiting agent on a phone, #3165) takes the bottom of the
 * pane's room: the terminal element stays as tall as the pane and the answer together, so wterm fits no new rows and the
 * pty is never resized (a resize makes the agent redraw under the answer it is about to get). The pane clips it above
 * the answer, moved up only as far as the screen's last drawn row needs to stay in view, never less than the cursor's
 * row: the rows that move out are the oldest at the top, as a shorter pty would scroll them, and nothing the program
 * drew is covered, the rows an agent draws under its cursor (an input box's border, a status line) included.
 */
export function useHeldGrid(
  wt: WTerm | null,
  pane: RefObject<HTMLDivElement | null>,
  below: ReactNode,
): { readonly ref: RefObject<HTMLDivElement | null>; readonly held: boolean } {
  const answer = useRef<HTMLDivElement | null>(null);
  const held = below !== null && below !== undefined && below !== false;
  useLayoutEffect(() => {
    const clip = pane.current;
    const room = answer.current;
    if (!held || wt === null || clip === null || room === null) return undefined;
    const element = wt.element;
    const place = (): void => {
      const core = wt.bridge;
      const cursor = core?.getCursor();
      if (core === null || cursor === undefined || wt.rows === 0) return;
      let last = wt.rows - 1;
      while (last > cursor.row && !drawnRow(core, last, wt.cols)) last -= 1;
      const end = ((last + 1) * element.clientHeight) / wt.rows;
      const hidden = Math.max(0, element.offsetHeight - clip.clientHeight);
      element.style.marginTop = `${-Math.min(hidden, Math.max(0, Math.ceil(end - clip.clientHeight)))}px`;
    };
    const height = (box: Element): number => box.getBoundingClientRect().height;
    // What the pane holds besides the element (its padding, anything else in its flow) stays the same, so the element
    // keeps the room it had before the answer took its share: the pane's and the answer's, less that.
    const besides = height(clip) - height(element);
    const size = (): void => {
      element.style.height = `${height(clip) + height(room) - besides}px`;
    };
    // Laid out before the browser's next resize observations, so wterm never sees its box shrink.
    const fill = (): void => {
      size();
      place();
    };
    // The height goes first: a box read while the element is `flex: none` with no height lays the scroller out at its
    // content height, where it has nothing to scroll, and the browser clamps its scrollTop to the top for good.
    size();
    element.style.flex = "none";
    place();
    const sized = new ResizeObserver(fill);
    sized.observe(room);
    sized.observe(clip);
    const painted = new MutationObserver(place);
    painted.observe(element, { childList: true, subtree: true, characterData: true });
    // A frame drawn with WebGL changes no DOM, so the observer above never sees it.
    const stopGpu = wt.onGpuDrawn(place);
    return () => {
      sized.disconnect();
      painted.disconnect();
      stopGpu();
      element.style.flex = "";
      element.style.height = "";
      element.style.marginTop = "";
    };
  }, [wt, held, pane]);
  return { ref: answer, held };
}
