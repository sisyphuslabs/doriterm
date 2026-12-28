import { createContext, use, useCallback, type RefObject } from "react";

/** A single opening action. Rectangles outlive a menu item removed by that action, without retaining its tree. */
export interface TransitionSource {
  readonly element: WeakRef<Element> | null;
  readonly rect: DOMRectReadOnly | null;
  readonly view: string;
  readonly tab: string | null;
  readonly space: string | null;
  readonly pane: string | null;
}

export interface TransitionOrigins {
  /**
   * Captured before a route's lazy load, and read as the route's surface mounts: every tooltip and menu reads these
   * origins, so a navigation must not change them. Local popups instead take the action that mounts them.
   */
  readonly route: () => TransitionSource | null;
  readonly capture: (anchor?: Element | null) => TransitionSource;
}

export const TransitionOrigin = createContext<TransitionOrigins | null>(null);

const sources = new WeakMap<Element, TransitionSource>();

/** A nested action inherits the place of its own surface, even when that surface is a portal. */
export function enclosingSource(element: Element | null): TransitionSource | null {
  for (let at = element; at; at = at.parentElement) {
    const source = sources.get(at);
    if (source) return source;
  }
  return null;
}

type Placement = "route-edge" | "route" | "dialog" | "floating" | "edge" | "panel";

/**
 * Bind one source per mounted surface, before focus moves. Edge travel uses the source view and its own edge.
 * A floating positioner's collision-adjusted pivot wins over the measured trigger. Centred Base UI dialogs
 * have an additional half-size CSS translate. Layout offsets exclude the entrance scale.
 */
export function useSurfaceRef<T extends HTMLElement = HTMLDivElement>(
  placement: Placement,
  ref?: RefObject<T | null>,
  trigger?: RefObject<Element | null>,
) {
  const origins = use(TransitionOrigin);
  return useCallback(
    (node: T | null) => {
      if (ref) ref.current = node;
      if (!node || !origins || sources.has(node)) return;
      const source =
        placement === "route" || placement === "route-edge" ? origins.route() : origins.capture(trigger?.current);
      if (!source) return;
      sources.set(node, source);
      const box = source.rect;
      if (!box || placement === "edge" || placement === "route-edge") return;
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      if (placement === "floating") {
        const parent = node.offsetParent?.getBoundingClientRect();
        node.style.setProperty("--source-origin", `${x - (parent?.left ?? 0)}px ${y - (parent?.top ?? 0)}px`);
        return;
      }
      const left = node.offsetLeft - (placement === "dialog" ? node.offsetWidth / 2 : 0);
      const top = node.offsetTop - (placement === "dialog" ? node.offsetHeight / 2 : 0);
      node.style.transformOrigin = `${x - left}px ${y - top}px`;
    },
    [origins, placement, ref, trigger],
  );
}
