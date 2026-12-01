import type { WTerm } from "@wterm/react";
import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";

/**
 * Keeps the grid at its size while `below` (the answer to a waiting agent on a phone, #3165) takes the bottom of the
 * pane's room: the terminal element stays as tall as the pane and the answer together, so wterm fits no new rows and the
 * pty is never resized (a resize makes the agent redraw under the answer it is about to get). The pane clips it above
 * the answer, moved up only as far as the cursor's row needs to stay in view: the rows that move out are the oldest at
 * the top, as a shorter pty would scroll them, and nothing between them and the cursor is covered.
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
      const cursor = wt.bridge?.getCursor();
      if (cursor === undefined || wt.rows === 0) return;
      const end = ((cursor.row + 1) * element.clientHeight) / wt.rows;
      const hidden = Math.max(0, element.offsetHeight - clip.clientHeight);
      element.style.marginTop = `${-Math.min(hidden, Math.max(0, Math.ceil(end - clip.clientHeight)))}px`;
    };
    const height = (box: Element): number => box.getBoundingClientRect().height;
    // What the pane holds besides the element (its padding, anything else in its flow) stays the same, so the element
    // keeps the room it had before the answer took its share: the pane's and the answer's, less that.
    const besides = height(clip) - height(element);
    // Laid out before the browser's next resize observations, so wterm never sees its box shrink.
    const fill = (): void => {
      element.style.height = `${height(clip) + height(room) - besides}px`;
      place();
    };
    element.style.flex = "none";
    fill();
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
