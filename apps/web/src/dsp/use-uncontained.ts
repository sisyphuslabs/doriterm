import { useLayoutEffect, type RefObject } from "react";

const panels = new WeakMap<Element, number>();

function count(element: Element, by: 1 | -1): void {
  const open = (panels.get(element) ?? 0) + by;
  panels.set(element, open);
  element.toggleAttribute("data-panel", open > 0);
}

/**
 * For a fixed panel: contained, a group of the transcript's rows would place the panel in itself and cut it at its edge, so what
 * holds the panel is not contained while it is open. The panel says so itself.
 */
export function useUncontained(panel: RefObject<Element | null>): void {
  useLayoutEffect(() => {
    const around: Element[] = [];
    for (let at = panel.current?.closest("[data-contained]"); at; at = at.parentElement?.closest("[data-contained]"))
      around.push(at);
    for (const element of around) count(element, 1);
    return () => {
      for (const element of around) count(element, -1);
    };
  }, [panel]);
}
