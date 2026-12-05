import type { WTerm } from "@wterm/react";
import { useEffect } from "react";

/** Scales native vertical scrollback without taking wheel events consumed by a terminal program. */
export function useWheelScroll(wt: WTerm | null, multiplier: number, browsing: boolean): void {
  useEffect(() => {
    if (wt === null || (multiplier === 1 && !browsing)) return undefined;
    const { element } = wt;
    let lastTop = element.scrollTop;
    let remainder = 0;
    const wheel = (event: WheelEvent): void => {
      // Read-only browsing handles the wheel in capture so it never reaches WTerm or the program.
      if (browsing) event.stopImmediatePropagation();
      if (multiplier === 1) return;
      // Read deltaMode first: some browsers expose deltas in different units when it goes unread.
      const mode = event.deltaMode;
      const { deltaX, deltaY } = event;
      // Outside read-only mode, WTerm's handler runs first, including its Shift+wheel mouse-reporting override.
      if (
        event.defaultPrevented ||
        !event.cancelable ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        deltaY === 0 ||
        Math.abs(deltaX) > Math.abs(deltaY) ||
        wt.bridge?.usingAltScreen() !== false
      ) {
        remainder = 0;
        return;
      }
      const top = element.scrollTop;
      const max = element.scrollHeight - element.clientHeight;
      if ((deltaY < 0 && top <= 0) || (deltaY > 0 && top >= max)) {
        remainder = 0;
        return;
      }
      const row =
        mode === WheelEvent.DOM_DELTA_LINE ? element.querySelector(".term-row:not(.term-scrollback-row)") : null;
      const unit =
        mode === WheelEvent.DOM_DELTA_PAGE ? element.clientHeight : (row?.getBoundingClientRect().height ?? 1);
      // Preserve small trackpad deltas that would otherwise round to zero, but not across other viewport movements.
      const target = top + deltaY * unit * multiplier + (top === lastTop ? remainder : 0);
      const clamped = Math.max(0, Math.min(max, target));
      event.preventDefault();
      element.scrollTop = clamped;
      lastTop = element.scrollTop;
      remainder = clamped - lastTop;
    };
    element.addEventListener("wheel", wheel, { capture: browsing, passive: multiplier === 1 });
    return () => element.removeEventListener("wheel", wheel, browsing);
  }, [wt, multiplier, browsing]);
}
