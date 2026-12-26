import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { MOTION } from "@doriface/ui";
import { COPY_PULSE, copySelectionText, pulseCopy } from "./copy-pulse.ts";
import { SELECTION_LAYER } from "./use-selection-cells.ts";

/**
 * A copy of a terminal selection pulses the copied cells once (#3459 U6): a layer over the WebGL canvas, one box per
 * selected run, that fades on the compositor. Element.animate is recorded, so each test sees exactly what played.
 */

interface Played {
  readonly layer: HTMLElement;
  readonly keyframes: Keyframe[];
  readonly options: KeyframeAnimationOptions;
  readonly animation: FakeAnimation;
}

/** An Animation that plays when the test says: finish() and cancel() fire their events as a browser's would. */
class FakeAnimation {
  cancelled = false;
  readonly #listeners = new Map<string, (() => void)[]>();
  addEventListener(type: string, listener: () => void): void {
    this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener]);
  }
  cancel(): void {
    this.cancelled = true;
    this.#fire("cancel");
  }
  finish(): void {
    this.#fire("finish");
  }
  #fire(type: string): void {
    for (const listener of this.#listeners.get(type) ?? []) listener();
  }
}

let played: Played[] = [];
let ownAnimate: typeof HTMLElement.prototype.animate | undefined;

function record(
  this: HTMLElement,
  keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
  options?: number | KeyframeAnimationOptions,
): Animation {
  const animation = new FakeAnimation();
  played.push({
    layer: this,
    keyframes: keyframes as Keyframe[],
    options: options as KeyframeAnimationOptions,
    animation,
  });
  return animation as unknown as Animation;
}

beforeAll(() => {
  GlobalRegistrator.register();
  ownAnimate = HTMLElement.prototype.animate;
  HTMLElement.prototype.animate = record;
});

afterEach(() => {
  played = [];
  document.body.replaceChildren();
});

afterAll(async () => {
  if (ownAnimate !== undefined) HTMLElement.prototype.animate = ownAnimate;
  await GlobalRegistrator.unregister();
});

/** A terminal whose grid holds the WebGL canvas and a selection layer painted with `boxes` (top, left, width, height). */
function terminal(boxes: readonly (readonly [number, number, number, number])[]): HTMLElement {
  const element = document.createElement("div");
  const grid = document.createElement("div");
  grid.className = "term-grid";
  const canvas = document.createElement("canvas");
  canvas.className = "term-gpu-canvas";
  const layer = document.createElement("div");
  layer.className = SELECTION_LAYER;
  for (const [top, left, width, height] of boxes) {
    const run = document.createElement("div");
    run.style.cssText = `position:absolute;top:${top}px;left:${left}px;width:${width}px;height:${height}px;`;
    layer.appendChild(run);
  }
  grid.append(canvas, layer);
  element.appendChild(grid);
  document.body.appendChild(element);
  return element;
}

const pulses = (element: HTMLElement) => element.querySelectorAll<HTMLElement>(`.${COPY_PULSE}`);

test("a copy pulses one box over each selected run, in the grid and above the WebGL canvas", () => {
  const element = terminal([
    [0, 16, 64, 18],
    [18, 0, 32, 18],
  ]);

  pulseCopy(element);

  const [layer, ...more] = pulses(element);
  expect(more).toHaveLength(0);
  expect(layer?.parentElement?.classList.contains("term-grid")).toBe(true);
  expect(Number(layer?.style.zIndex)).toBeGreaterThan(0);
  expect(layer?.style.pointerEvents).toBe("none");
  expect(layer?.getAttribute("aria-hidden")).toBe("true");
  const boxes = [...(layer?.children ?? [])].map((box) => {
    const { top, left, width, height } = (box as HTMLElement).style;
    return [top, left, width, height];
  });
  expect(boxes).toEqual([
    ["0px", "16px", "64px", "18px"],
    ["18px", "0px", "32px", "18px"],
  ]);
});

test("the pulse fades opacity alone, on the copy motion token, so the compositor plays it without a canvas redraw", () => {
  const element = terminal([[0, 0, 40, 18]]);

  pulseCopy(element);

  expect(played).toHaveLength(1);
  const [pulse] = played;
  const properties = new Set(pulse?.keyframes.flatMap((frame) => Object.keys(frame).filter((key) => key !== "offset")));
  expect([...properties]).toEqual(["opacity"]);
  expect(pulse?.keyframes.at(0)?.["opacity"]).toBe(1);
  expect(pulse?.keyframes.at(-1)?.["opacity"]).toBe(0);
  expect(pulse?.options.duration).toBe(MOTION.copy.duration);
  expect(pulse?.options.easing).toBe(MOTION.copy.easing);
});

test("the layer goes once the pulse has played", () => {
  const element = terminal([[0, 0, 40, 18]]);

  pulseCopy(element);
  played[0]?.animation.finish();

  expect(pulses(element)).toHaveLength(0);
});

test("a second copy while one pulses replaces it: one layer, the first animation cancelled", () => {
  const element = terminal([[0, 0, 40, 18]]);

  pulseCopy(element);
  pulseCopy(element);

  expect(pulses(element)).toHaveLength(1);
  expect(played[0]?.animation.cancelled).toBe(true);
  expect(played[1]?.animation.cancelled).toBe(false);
});

test("nothing selected, nothing pulses", () => {
  const element = terminal([]);

  pulseCopy(element);

  expect(pulses(element)).toHaveLength(0);
  expect(played).toHaveLength(0);
});

test("copySelectionText writes the copied text and pulses; an empty selection does neither", async () => {
  const written: string[] = [];
  const clipboard = { writeText: async (text: string) => void written.push(text) };
  const element = terminal([[0, 0, 40, 18]]);

  // Spaces alone are nothing once trimmed: written, they would empty the clipboard.
  for (const nothing of ["", "  ", " \n\n"]) copySelectionText(element, nothing, true, clipboard);
  await Promise.resolve();
  expect(written).toEqual([]);
  expect(played).toHaveLength(0);

  copySelectionText(element, "a  \n\n", true, clipboard);
  await Promise.resolve();
  expect(written).toEqual(["a"]);
  expect(played).toHaveLength(1);
});
