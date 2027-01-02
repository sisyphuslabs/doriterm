import { reducedMotion } from "@doriface/ui";
import { type RefObject, useLayoutEffect, useRef } from "react";

const GROW = { duration: 600, easing: "cubic-bezier(0.23, 1, 0.32, 1)" };

/** As a meter first shows, each part marked `data-meter-grow` grows from nothing to its size. */
export function useMeterGrow(): RefObject<HTMLDivElement | null> {
  const rootRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (root === null || reducedMotion()) return undefined;
    const animations: Animation[] = [];
    for (const el of root.querySelectorAll<HTMLElement>("[data-meter-grow='bar']")) {
      const width = el.style.width;
      if (width === "" || width === "0%") continue;
      animations.push(el.animate([{ width: "0%" }, { width }], GROW));
    }
    for (const el of root.querySelectorAll<SVGCircleElement>("[data-meter-grow='ring']")) {
      const dash = el.style.getPropertyValue("stroke-dasharray");
      if (dash === "" || dash.startsWith("0 ")) continue;
      animations.push(el.animate([{ strokeDasharray: "0 1" }, { strokeDasharray: dash }], GROW));
    }
    return () => {
      for (const animation of animations) animation.cancel();
    };
  }, []);
  return rootRef;
}
