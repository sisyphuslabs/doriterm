import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import type { Arrangement, Rect } from "../layout/rects.ts";
import { motionsOf } from "./motion-target.ts";
import { hitArea } from "./pane-divider.tsx";

/** Lays out the tab in view in a box of this size at this place on the page; null with no tab in view. */
export type ArrangeShown = (size: Rect, page: Rect) => Arrangement | null;

/**
 * The panes' box: its size, for laying them out, and its place on the page, for finding the hinge in it. A box that
 * changes size (the sidebar dragged or sliding, the window resized) takes the panes and lines of the tab in view along
 * in the frame it changed: its resize observer puts them where `arrange` lays them out in the new box before that
 * frame paints, where the render of the new size lands a frame later and would leave them behind their box for a
 * frame. That render puts them in the same places.
 */
export function usePaneBox(arrange: ArrangeShown): [RefObject<HTMLDivElement | null>, Rect, Rect] {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(arrange);
  latest.current = arrange;
  const [size, setSize] = useState<Rect>({ x: 0, y: 0, width: 0, height: 0 });
  const [page, setPage] = useState<Rect>({ x: 0, y: 0, width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return undefined;
    const measure = (): readonly [Rect, Rect] => {
      const { clientWidth: width, clientHeight: height } = element;
      const { left: x, top: y } = element.getBoundingClientRect();
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { x: 0, y: 0, width, height }));
      setPage((prev) =>
        prev.x === x && prev.y === y && prev.width === width && prev.height === height ? prev : { x, y, width, height },
      );
      return [
        { x: 0, y: 0, width, height },
        { x, y, width, height },
      ];
    };
    measure();
    const observer = new ResizeObserver(() => {
      const [box, at] = measure();
      const panel = element.querySelector<HTMLElement>(':scope > [role="tabpanel"]:not([hidden])');
      const arrangement = panel === null ? null : latest.current(box, at);
      if (panel !== null && arrangement !== null) follow(panel, arrangement);
    });
    observer.observe(element);
    // A fold moves the box on the page without always resizing it (the sidebar rail widens past the hinge).
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  return [ref, size, page];
}

/**
 * Puts a tab's panes and lines where `arrangement` lays them out. A pane in a layout move is left to the render, which
 * ends the move first (usePaneMotion): the box and clip the move holds would not fit a new place.
 */
function follow(panel: HTMLElement, { panes, dividers }: Arrangement): void {
  for (const element of panel.querySelectorAll<HTMLElement>(":scope > [data-pane]")) {
    const rect = panes.get(element.dataset["pane"] ?? "");
    if (rect !== undefined && !motionsOf(element).moving) place(element, rect);
  }
  for (const element of panel.querySelectorAll<HTMLElement>(":scope > [data-container][data-index]")) {
    const { container, index } = element.dataset;
    const divider = dividers.find((line) => line.container === container && String(line.index) === index);
    if (divider !== undefined) place(element, hitArea(divider));
  }
}

/** Puts an element at `rect` in the panes' box, as its render's left, top, width and height put it. */
function place(element: HTMLElement, { x, y, width, height }: Rect): void {
  Object.assign(element.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
}
