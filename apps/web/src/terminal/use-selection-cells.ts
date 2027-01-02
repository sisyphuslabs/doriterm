import type { WTerm } from "@wterm/dom";
import { useEffect } from "react";
import { heldSelection, onHeldSelection, pinHeldRanges } from "./held-selection.ts";
import { ptyFitScaleOf } from "./pty-fit-scale.ts";
import { cellRect, selectedCells } from "./selection-cells.ts";

/** The layer the selected cells are painted in, inside the grid, above the cell backgrounds and below the text. */
export const SELECTION_LAYER = "term-selection-cells";

/** The selected text, which render-css.ts draws in the selection's foreground: a held range is no document selection. */
const TEXT = "term-selection";

function selectedText(): Highlight | null {
  if (typeof CSS === "undefined" || !("highlights" in CSS)) return null;
  const known = CSS.highlights.get(TEXT);
  if (known !== undefined) return known;
  const highlight = new Highlight();
  CSS.highlights.set(TEXT, highlight);
  return highlight;
}

/**
 * Paints the document selection over this terminal as whole cells (#410). The browser's own highlight follows each
 * glyph's box, so a wide character drawn by a fallback face, at its own size, paints taller or narrower than its two
 * cells; render-css.ts turns that highlight off inside rows, and this layer paints the cells instead, as Ghostty does.
 *
 * A selection a press left is painted from the terminal's held range (held-selection.ts): the document keeps no
 * selection the browser would read as a non-editable one, which is what stops IME composition (#592).
 *
 * The cells are a block in the selection background with their text in the selection foreground, as Ghostty draws a
 * selection. A terminal drawn with WebGL is told the same cells and draws them itself, so a drag never swaps its glyphs
 * for the DOM's: they would land a pixel or so apart, and the canvas would cover this layer.
 */
export function useSelectionCells(wt: WTerm | null): void {
  useEffect(() => {
    if (wt === null) return undefined;
    const doc = wt.element.ownerDocument;
    const layer = doc.createElement("div");
    layer.className = SELECTION_LAYER;
    layer.setAttribute("aria-hidden", "true");
    layer.style.cssText =
      "position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;user-select:none;z-index:-1;";
    const text = selectedText();
    let shown: readonly Range[] = [];
    const showText = (ranges: readonly Range[]): void => {
      for (const range of shown) text?.delete(range);
      shown = ranges;
      for (const range of ranges) text?.add(range);
    };
    let frame = 0;
    const paint = (): void => {
      frame = 0;
      const grid = wt.element.querySelector<HTMLElement>(".term-grid");
      const selection = doc.getSelection();
      const native =
        selection !== null && selection.rangeCount > 0 && !selection.isCollapsed ? selection.getRangeAt(0) : null;
      const range = native ?? heldSelection(wt.element)?.range ?? null;
      const cell = parseFloat(getComputedStyle(wt.element).getPropertyValue("--term-cell-width")) || 0;
      // Select all and an Alt+drag's rectangle are wterm's own, on no range of the document.
      const own = wt.historyCells();
      const rects =
        own.length > 0
          ? own.map(({ row, from, to }) => cellRect(row, from, to, cell))
          : grid === null || range === null
            ? []
            : selectedCells(range, grid, cell, wt.cols, ptyFitScaleOf(wt.element), (row, node, offset) =>
                wt.columnAtPoint(row, node, offset),
              );
      wt.setSelectedCells(rects);
      if (rects.length === 0) {
        showText([]);
        layer.replaceChildren();
        return;
      }
      showText(own.length > 0 ? own.map((cells) => cells.text) : range === null ? [] : [range]);
      // wterm clears the grid when it sets up again (a resize), so the layer goes back in each time it paints.
      if (layer.parentNode !== grid && grid !== null) grid.appendChild(layer);
      layer.replaceChildren(
        ...rects.map((rect) => {
          const cellRun = doc.createElement("div");
          cellRun.style.cssText = `position:absolute;top:${rect.top}px;left:${rect.left}px;width:${rect.width}px;height:${rect.height}px;background:var(--term-selection-bg, rgb(80 140 255 / 30%));`;
          return cellRun;
        }),
      );
    };
    const schedule = (): void => {
      if (frame === 0) frame = requestAnimationFrame(paint);
    };
    doc.addEventListener("selectionchange", schedule);
    const stopHeld = onHeldSelection(wt.element, schedule);
    const stopHistory = wt.onHistorySelection(schedule);
    const stopPins = pinHeldRanges(wt.element, {
      pin: (range, moved) => wt.pinRange(range, moved),
      text: (range) => wt.rangeText(range),
    });
    const resized = new ResizeObserver(schedule);
    resized.observe(wt.element);
    return () => {
      doc.removeEventListener("selectionchange", schedule);
      stopHeld();
      stopHistory();
      stopPins();
      resized.disconnect();
      if (frame !== 0) cancelAnimationFrame(frame);
      showText([]);
      wt.setSelectedCells([]);
      layer.remove();
    };
  }, [wt]);
}
