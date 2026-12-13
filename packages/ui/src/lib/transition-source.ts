import { createContext, use, useLayoutEffect, type RefObject } from "react";

/** A single opening action. Rectangles outlive a menu item removed by that action, without retaining its tree. */
export interface TransitionSource {
  readonly element: WeakRef<Element> | null;
  readonly rect: DOMRectReadOnly | null;
  readonly view: string;
  readonly tab: string | null;
  readonly space: string | null;
  readonly pane: string | null;
}

export const TransitionOrigin = createContext<TransitionSource | null>(null);

/** Centred panels use the same local pivot on arrival and departure. Layout offsets exclude the arrival scale. */
export function usePanelOrigin(panel: RefObject<HTMLElement | null>): void {
  const source = use(TransitionOrigin);
  useLayoutEffect(() => {
    const node = panel.current;
    const rect = source?.rect;
    if (!node || !rect) return;
    const x = rect.left + rect.width / 2 - node.offsetLeft;
    const y = rect.top + rect.height / 2 - node.offsetTop;
    node.style.transformOrigin = `${x}px ${y}px`;
  }, [panel, source]);
}
