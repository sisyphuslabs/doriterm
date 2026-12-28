import type { PinnedRange } from "@wterm/dom";
import type { WTerm } from "@wterm/react";
import { useEffect } from "react";
import { holdSelection } from "./held-selection.ts";

/**
 * A double-click takes the word under the pointer as it is drawn at the press, a triple click the line, and a drag from
 * there goes on by words or lines. The view holds it from that moment (held-selection.ts), so output that arrives before
 * the release changes nothing (#5109).
 *
 * wterm selects on the click instead. It does so only while the screen is drawn up to date, which it hardly ever is beside
 * a program that writes, and the browser sends no click at all when the pressed row was redrawn meanwhile. The press and
 * its click are cancelled here, so neither the browser nor wterm adds a selection of its own.
 */
export function useMultiClickSelect(wt: WTerm | null): void {
  useEffect(() => {
    if (wt === null) return undefined;
    const element = wt.element;
    const doc = element.ownerDocument;
    let taken = false;
    let unit: "word" | "line" = "word";
    let press: PinnedRange | null = null;
    const extend = (event: MouseEvent): void => {
      const pressed = press?.range() ?? null;
      const over = wt.drawnUnit(event.clientX, event.clientY, unit, true);
      if (over === null || pressed === null) return;
      const range = doc.createRange();
      const first = pressed.compareBoundaryPoints(Range.START_TO_START, over) <= 0 ? pressed : over;
      const last = pressed.compareBoundaryPoints(Range.END_TO_END, over) >= 0 ? pressed : over;
      range.setStart(first.startContainer, first.startOffset);
      range.setEnd(last.endContainer, last.endOffset);
      holdSelection(element, range);
    };
    const stop = (): void => {
      press?.dispose();
      press = null;
      window.removeEventListener("mousemove", extend);
      window.removeEventListener("mouseup", stop);
    };
    const onDown = (event: MouseEvent): void => {
      stop();
      taken = false;
      if (event.button !== 0 || event.detail < 2 || event.detail > 3) return;
      if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
      unit = event.detail === 2 ? "word" : "line";
      const range = wt.drawnUnit(event.clientX, event.clientY, unit);
      if (range === null) return;
      taken = true;
      press = wt.pinRange(range, () => undefined);
      event.preventDefault();
      holdSelection(element, range);
      window.addEventListener("mousemove", extend);
      window.addEventListener("mouseup", stop);
    };
    const onClick = (event: MouseEvent): void => {
      if (taken && event.detail >= 2) event.preventDefault();
    };
    element.addEventListener("mousedown", onDown, { capture: true });
    element.addEventListener("click", onClick, { capture: true });
    window.addEventListener("blur", stop);
    return () => {
      stop();
      element.removeEventListener("mousedown", onDown, { capture: true });
      element.removeEventListener("click", onClick, { capture: true });
      window.removeEventListener("blur", stop);
    };
  }, [wt]);
}
