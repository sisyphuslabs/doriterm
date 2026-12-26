import { MOTION } from "@doriface/ui";
import { copiedText } from "./copied-text.ts";
import { SELECTION_LAYER } from "./use-selection-cells.ts";

/** The layer a copy lights, inside the grid and above the WebGL canvas (z-index 0 in @wterm/dom's terminal.css). */
export const COPY_PULSE = "term-copy-pulse";

const playing = new WeakMap<Element, Animation>();

/**
 * Lights the selected cells of the terminal `element` once and fades them (#3459 U6), so a copy is seen as well as made.
 * The boxes are the ones use-selection-cells.ts painted for the selection; the layer sits over the canvas and fades
 * opacity alone, which the compositor plays without a redraw of the canvas or a layout. A copy while one still plays
 * takes its place.
 */
export function pulseCopy(element: HTMLElement): void {
  const grid = element.querySelector<HTMLElement>(".term-grid");
  const runs = grid?.querySelector(`:scope > .${SELECTION_LAYER}`)?.children;
  if (grid === null || grid === undefined || runs === undefined || runs.length === 0) return;
  playing.get(element)?.cancel();
  for (const old of grid.querySelectorAll(`:scope > .${COPY_PULSE}`)) old.remove();
  const doc = element.ownerDocument;
  const layer = doc.createElement("div");
  layer.className = COPY_PULSE;
  layer.setAttribute("aria-hidden", "true");
  layer.style.cssText = "position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;z-index:1;";
  for (const run of runs) {
    if (!(run instanceof HTMLElement)) continue;
    const { top, left, width, height } = run.style;
    const box = doc.createElement("div");
    box.style.cssText = `position:absolute;top:${top};left:${left};width:${width};height:${height};background:var(--term-selection-bg, rgb(80 140 255 / 30%));`;
    layer.appendChild(box);
  }
  grid.appendChild(layer);
  const animation = layer.animate([{ opacity: 1 }, { opacity: 0 }], { ...MOTION.copy, fill: "forwards" });
  playing.set(element, animation);
  const done = (): void => {
    layer.remove();
    if (playing.get(element) === animation) playing.delete(element);
  };
  animation.addEventListener("finish", done, { once: true });
  animation.addEventListener("cancel", done, { once: true });
}

/** Puts a terminal selection's `text` on the clipboard as copiedText makes it, and pulses the copied cells, if shown. */
export function copySelectionText(
  element: HTMLElement | undefined,
  text: string,
  trim: boolean,
  clipboard: Pick<Clipboard, "writeText"> | undefined = navigator.clipboard,
): void {
  const copied = copiedText(text, trim);
  if (copied === "") return;
  void clipboard?.writeText(copied).catch(() => undefined);
  if (element !== undefined) pulseCopy(element);
}
