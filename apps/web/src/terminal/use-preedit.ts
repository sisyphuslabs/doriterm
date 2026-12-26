import type { WTerm } from "@wterm/react";
import { useEffect, useMemo } from "react";
import { wideGlyphScaler } from "./face-scales.ts";
import { CodepointWidths, type PreeditCodepoint, preeditRange } from "./preedit.ts";
import type { PredictedCursor } from "./use-prediction-overlay.ts";

export interface LivePreedit {
  readonly text: () => string;
  readonly subscribe: (changed: () => void) => () => void;
}

function preeditChannel(): LivePreedit & { readonly set: (next: string) => void } {
  let current = "";
  const listeners = new Set<() => void>();
  return {
    text: () => current,
    subscribe: (changed) => {
      listeners.add(changed);
      return () => {
        listeners.delete(changed);
      };
    },
    set: (next) => {
      if (next === current) return;
      current = next;
      for (const listener of listeners) listener();
    },
  };
}

/** The cells a preedit is drawn in, built as the renderer builds a row's cells so a wide one gets its fitted size. */
function preeditCells(element: HTMLElement, codepoints: readonly PreeditCodepoint[]): HTMLElement[] {
  const scale = wideGlyphScaler(element);
  return codepoints.map((codepoint) => {
    const cell = element.ownerDocument.createElement("span");
    if (codepoint.wide) {
      cell.className = "term-wide";
      // The committed cell's own box: two cells wide, the glyph centered in them (.term-wide), so the overlay's box
      // and ink sit where the grid sits the same glyph once committed.
      cell.style.width = "calc(2 * var(--term-cell-width, 1ch))";
      const factor = scale?.(codepoint.text) ?? 1;
      if (factor !== 1) cell.style.fontSize = `${factor}em`;
    }
    cell.textContent = codepoint.text;
    return cell;
  });
}

/**
 * Draws the text an input method is composing as Ghostty does (renderer/generic.zig): as cells at the cursor, a wide
 * codepoint over two cells at the size its committed glyph will have, underlined, shifted left at the row's end, over the
 * cells it covers, and with no cursor drawn meanwhile. The input element keeps the composition; it only stops painting it
 * (#674). Like Ghostty's per-frame preedit, it is placed again whenever the grid changes or resizes while composing, so
 * output that moves the cursor (the echo of a key typed just before) takes the preedit with it. While predicted keys are
 * drawn it starts at the predicted cursor, after them, not at the real cursor, which lags it by every unconfirmed cell
 * (design review HIGH 3(b), #1439), and it moves when that cursor does.
 */
export function usePreedit(wt: WTerm | null, predicted: PredictedCursor | null = null): LivePreedit {
  const channel = useMemo(() => preeditChannel(), []);
  useEffect(() => {
    if (wt === null) {
      channel.set("");
      return undefined;
    }
    const element = wt.element;
    const input = element.querySelector("textarea");
    if (input === null) {
      channel.set("");
      return undefined;
    }
    const grid = element.querySelector(".term-grid") ?? element;
    const widths = new CodepointWidths();
    let shown: HTMLElement | null = null;
    let generation = 0;
    let composing = "";
    let frame = 0;
    const replace = (): void => {
      if (composing === "" || frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (composing !== "") void draw(composing);
      });
    };
    // The preedit is appended outside the grid, so drawing it does not wake these.
    const changed = new MutationObserver(replace);
    const resized = new ResizeObserver(replace);
    const unpredict = predicted?.subscribe(replace);
    const clear = (): void => {
      generation += 1;
      composing = "";
      channel.set("");
      cancelAnimationFrame(frame);
      frame = 0;
      changed.disconnect();
      resized.disconnect();
      shown?.remove();
      shown = null;
      delete element.dataset["preedit"];
    };
    const draw = async (text: string): Promise<void> => {
      const mine = (generation += 1);
      if (wt.bridge === null) return;
      const codepoints = await widths.of(text);
      const bridge = wt.bridge;
      const first = element.querySelector<HTMLElement>(".term-row:not(.term-scrollback-row)");
      if (mine !== generation || bridge === null || first === null) return;
      const cell = Number.parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width"));
      if (!(cell > 0)) return;
      const cols = bridge.getCols();
      const cursor = predicted?.cursor() ?? bridge.getCursor();
      const range = preeditRange(codepoints, Math.min(cursor.col, cols - 1), cols - 1);
      const drawn = codepoints.slice(range.offset);
      const host = element.getBoundingClientRect();
      const origin = first.getBoundingClientRect();
      const left = `${origin.left - host.left - element.clientLeft + element.scrollLeft + range.start * cell}px`;
      const top = `${origin.top - host.top - element.clientTop + element.scrollTop + cursor.row * origin.height}px`;
      // One element for the whole composition, changed in place: each grid change places it again.
      if (shown === null) {
        shown = element.ownerDocument.createElement("div");
        shown.className = "term-row term-preedit";
        shown.setAttribute("aria-hidden", "true");
        element.dataset["preedit"] = "";
        element.appendChild(shown);
      }
      if (shown.textContent !== drawn.map((each) => each.text).join("")) {
        shown.replaceChildren(...preeditCells(element, drawn));
      }
      if (shown.style.left !== left) shown.style.left = left;
      if (shown.style.top !== top) shown.style.top = top;
    };
    const show = (text: string): void => {
      if (composing === "") {
        changed.observe(grid, { childList: true, subtree: true, characterData: true, attributes: true });
        resized.observe(element);
      }
      composing = text;
      channel.set(text);
      void draw(composing);
    };
    const onStart = (event: CompositionEvent): void => {
      if (event.data !== "") show(event.data);
    };
    const onUpdate = (event: CompositionEvent): void => {
      if (event.data === "") {
        clear();
        return;
      }
      show(event.data);
    };
    input.addEventListener("compositionstart", onStart);
    input.addEventListener("compositionupdate", onUpdate);
    input.addEventListener("compositionend", clear);
    input.addEventListener("blur", clear);
    // A WebKit Korean keyboard composes with no composition events: the input handler hands over the syllable still
    // being typed ("" once none is), and the field below paints none of it, so this overlay is what draws it, at the
    // cells' own metrics (#3071).
    wt.setPreeditListener((text) => (text === "" ? clear() : show(text)));
    return () => {
      wt.setPreeditListener(null);
      input.removeEventListener("compositionstart", onStart);
      input.removeEventListener("compositionupdate", onUpdate);
      input.removeEventListener("compositionend", clear);
      input.removeEventListener("blur", clear);
      unpredict?.();
      clear();
      widths.dispose();
    };
  }, [wt, predicted, channel]);
  return channel;
}
