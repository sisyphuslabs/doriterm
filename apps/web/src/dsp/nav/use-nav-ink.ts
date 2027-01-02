import { useLayoutEffect, useState, type RefObject } from "react";
import type { NavVariant } from "./nav-items.ts";

export interface NavInk {
  readonly left: number;
  readonly width: number;
}

/** Where the line under the active link is, measured again whenever the bar or that link changes size. */
export function useNavInk(
  variant: NavVariant,
  barRef: RefObject<HTMLDivElement | null>,
  itemRefs: RefObject<ReadonlyMap<string, HTMLElement>>,
  activeItemId: string | undefined,
  itemsKey: string,
): NavInk | null {
  const [ink, setInk] = useState<NavInk | null>(null);

  useLayoutEffect(() => {
    if (variant !== "links") {
      setInk(null);
      return;
    }
    const bar = barRef.current;
    const item = activeItemId === undefined ? undefined : itemRefs.current.get(activeItemId);
    if (bar === null || item === undefined) {
      setInk(null);
      return;
    }
    const measure = (): void => {
      const barRect = bar.getBoundingClientRect();
      const itemRect = item.getBoundingClientRect();
      const next = { left: itemRect.left - barRect.left, width: itemRect.width };
      setInk((prev) =>
        prev !== null && Math.abs(prev.left - next.left) < 0.5 && Math.abs(prev.width - next.width) < 0.5 ? prev : next,
      );
    };
    measure();
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    observer.observe(item);
    return () => observer.disconnect();
  }, [variant, activeItemId, itemsKey]);

  return ink;
}
