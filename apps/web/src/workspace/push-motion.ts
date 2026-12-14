import type { MotionTiming } from "@doriface/ui";
import { motionsOf } from "./motion-target.ts";

// How the screen stack's layers move (push-stack.tsx): the push's cover and shade, and what a running push is drawn at.

/** How far the covered screen moves while a screen is pushed over it, as a share of its width: a third, as on iOS. */
export const PARALLAX = 0.3;
/**
 * The covered screen dims as it is covered, as on iOS, by a black shade at this opacity over it (brightness 0.85); it is
 * under an opaque screen, so no text crosses text.
 */
export const COVERED_SHADE = 0.15;
export const PARALLAX_X = `translateX(${-PARALLAX * 100}%)`;

export function runMotion(layer: HTMLElement, keyframes: Keyframe[], timing: MotionTiming, fill?: FillMode): Animation {
  return motionsOf(layer).play(layer.animate(keyframes, fill === undefined ? timing : { ...timing, fill }));
}

/** Dims `layer` by a black shade over it whose opacity plays `from` to `to`, on the compositor; it goes with the motion. */
export function shade(layer: HTMLElement, [from, to]: readonly [number, number], timing: MotionTiming): Animation {
  const over = layer.ownerDocument.createElement("div");
  over.dataset["shade"] = "";
  over.inert = true;
  over.style.cssText = "position:absolute;inset:0;background:#000;pointer-events:none;z-index:2147483647;";
  layer.append(over);
  const motion = over.animate([{ opacity: from }, { opacity: to }], { ...timing, fill: "forwards" });
  const remove = (): void => over.remove();
  motion.finished.then(remove, remove);
  return motionsOf(layer).play(motion);
}

/** Direct `.motion-push` screens inside `layer` (depth <= 2), avoiding subtree walks over spinners or terminal cells. */
export const pushScreensOf = (layer: HTMLElement): HTMLElement[] => [
  ...(layer.classList.contains("motion-push") ? [layer] : []),
  ...layer.querySelectorAll<HTMLElement>(":scope > .motion-push, :scope > * > .motion-push"),
];

const isArrivalTransition = (motion: Animation, screen: HTMLElement): boolean =>
  typeof CSSTransition !== "undefined" &&
  motion instanceof CSSTransition &&
  motion.transitionProperty === "transform" &&
  motion.effect instanceof KeyframeEffect &&
  motion.effect.target === screen;

/** The motions in `animations` that end: an endless one (a spinner) is never waited on. */
export const finite = (animations: readonly Animation[]): Animation[] =>
  animations.filter((motion) => motion.effect?.getComputedTiming().endTime !== Number.POSITIVE_INFINITY);

/** Where a covered screen is drawn by the push still covering it, or null when idle. */
export function coveredAt(layer: HTMLElement): { readonly transform: string; readonly shade: number } | null {
  if (layer.dataset["moving"] === undefined && !motionsOf(layer).moving) return null;
  const over = layer.querySelector(":scope > [data-shade]");
  return {
    transform: getComputedStyle(layer).transform,
    shade: over === null ? COVERED_SHADE : Number(getComputedStyle(over).opacity),
  };
}

interface Arrival {
  readonly left: number;
  readonly finish: Animation[];
  readonly extra: Animation[];
}

/** Reads arriving `.motion-push` transform offset and transitions before any DOM write. */
export function readArrival(layer: HTMLElement): Arrival {
  let left = 0;
  const finish: Animation[] = [];
  const extra: Animation[] = [];
  for (const screen of pushScreensOf(layer)) {
    for (const motion of screen.getAnimations()) {
      if (isArrivalTransition(motion, screen)) {
        left += new DOMMatrixReadOnly(getComputedStyle(screen).transform).m41;
        finish.push(motion);
      } else extra.push(motion);
    }
  }
  return { left, finish, extra };
}
