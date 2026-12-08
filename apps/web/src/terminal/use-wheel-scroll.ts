import type { WTerm } from "@wterm/react";
import { useEffect } from "react";

/**
 * Attaches native vertical scrollback scaling without taking wheel events consumed by a terminal program.
 * Caches row height across resize boundaries and avoids a read-after-write scrollTop reflow per wheel tick (#3611).
 */
export function attachWheelScroll(wt: WTerm, multiplier: number, browsing: boolean): () => void {
  const { element } = wt;
  let lastTop = element.scrollTop;
  let remainder = 0;
  let cachedRowHeight = 0;
  let cachedStyleKey = "";
  const styleKey = (): string => {
    const s = element.style;
    return `${s?.getPropertyValue?.("--term-cell-height") ?? ""}|${s?.fontSize ?? ""}|${s?.lineHeight ?? ""}|${wt.rows}`;
  };
  const invalidate = (): void => {
    cachedRowHeight = 0;
  };
  const resize = typeof ResizeObserver === "function" ? new ResizeObserver(invalidate) : null;
  const attrs = typeof MutationObserver === "function" ? new MutationObserver(invalidate) : null;
  resize?.observe(element);
  attrs?.observe(element, { attributes: true, attributeFilter: ["style", "class"] });
  const rowHeight = (): number => {
    const key = styleKey();
    if (cachedRowHeight > 0 && key === cachedStyleKey) return cachedRowHeight;
    cachedStyleKey = key;
    const row = element.querySelector(".term-row:not(.term-scrollback-row)");
    cachedRowHeight = row?.getBoundingClientRect().height ?? 0;
    return cachedRowHeight > 0 ? cachedRowHeight : 1;
  };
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
    const unit =
      mode === WheelEvent.DOM_DELTA_PAGE ? element.clientHeight : mode === WheelEvent.DOM_DELTA_LINE ? rowHeight() : 1;
    // Preserve small trackpad deltas that would otherwise round to zero, but not across other viewport movements.
    const target = top + deltaY * unit * multiplier + (Math.abs(top - lastTop) <= 1 ? remainder : 0);
    const clamped = Math.max(0, Math.min(max, target));
    const rounded = Math.round(clamped);
    event.preventDefault();
    element.scrollTop = rounded;
    lastTop = rounded;
    remainder = clamped === 0 || clamped === max ? 0 : clamped - rounded;
  };
  element.addEventListener("wheel", wheel, { capture: browsing, passive: multiplier === 1 });
  return () => {
    resize?.disconnect();
    attrs?.disconnect();
    element.removeEventListener("wheel", wheel, browsing);
  };
}

/** Scales native vertical scrollback without taking wheel events consumed by a terminal program. */
export function useWheelScroll(wt: WTerm | null, multiplier: number, browsing: boolean): void {
  useEffect(() => {
    if (wt === null || (multiplier === 1 && !browsing)) return undefined;
    return attachWheelScroll(wt, multiplier, browsing);
  }, [wt, multiplier, browsing]);
}
