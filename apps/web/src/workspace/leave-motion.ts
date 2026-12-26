import { useStableCallback } from "./use-stable-callback.ts";
import { type MotionTiming, reducedMotion } from "@doriface/ui";
import { createContext, type RefObject, use, useLayoutEffect, useRef } from "react";

/** How a region leaves: its picture plays these keyframes once, then goes (DESIGN.md 6). */
export interface LeaveMotion {
  readonly keyframes: Keyframe[];
  /**
   * The timing, or the call that reads it as the picture starts to leave: `() => MOTION.back` follows an Animation style
   * picked while the region was on screen, which a timing read at render or at module load would not (#3459 U8).
   */
  readonly timing: MotionTiming | (() => MotionTiming);
  /** Laid under the page instead of over it: the screen a push covers stays beneath the arriving screen. */
  readonly under?: boolean;
  /** Explicit stacking layer for the leaving picture; defaults to 0 when `under`, else 40. */
  readonly zIndex?: number;
  /** Optional group tag so a reversal (e.g. reopening the sidebar mid-close) can cancel in-flight ghosts (#3586). */
  readonly tag?: string;
  /** A shade over the picture whose opacity plays from the first to the second value (shadeOver). */
  readonly shade?: readonly [from: number, to: number];
  /** Optional hook run once the picture is mounted, e.g. to fade header chrome before it reaches the traffic lights. */
  readonly onPlay?: (ghost: HTMLElement, timing: MotionTiming) => void;
}

/** Attributes that name a live thing (a terminal, a landmark, an element to find): a picture of the screen keeps none. */
const IDENTITY = [
  "id",
  "role",
  "aria-label",
  "aria-labelledby",
  "aria-modal",
  "data-terminal",
  "data-browsing",
  "data-slot",
  "data-sidebar-drawer",
  "data-settings-sheet",
  "data-settings-dialog",
  "data-machine-header",
  "data-machine-dot",
  "data-tab-id",
  "data-drag-id",
  // A picture never drags the desktop window: the live titlebar under it keeps its own drag and no-drag regions.
  "data-titlebar",
] as const;

/** A picture of a region, and where each of its scrolled elements stood: a copy of the DOM keeps no scroll offsets. */
export interface Picture {
  readonly ghost: HTMLElement;
  /** By the element's place in the region's document order (the region first): its scrollTop and scrollLeft. */
  readonly scrolled: readonly (readonly [place: number, top: number, left: number])[];
}

const inOrder = (root: HTMLElement): Element[] => [root, ...root.querySelectorAll("*")];

/**
 * A still picture of `region` at `box`: no names, no roles, no input, nothing a query for the live region can find.
 * `data-leaving` keeps every transition in it off (base.css), so nothing in it eases in from @starting-style again.
 */
export function pictureOf(region: HTMLElement, box: DOMRect = region.getBoundingClientRect()): Picture | null {
  const ghost = region.cloneNode(true);
  if (!(ghost instanceof HTMLElement)) return null;
  const scrolled = inOrder(region).flatMap((element, place) =>
    element.scrollTop === 0 && element.scrollLeft === 0
      ? []
      : [[place, element.scrollTop, element.scrollLeft] as const],
  );
  for (const element of inOrder(ghost)) for (const name of IDENTITY) element.removeAttribute(name);
  ghost.setAttribute("aria-hidden", "true");
  ghost.setAttribute("inert", "");
  ghost.dataset["leaving"] = "";
  ghost.style.cssText += `;position:fixed;inset:auto;left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px;margin:0;pointer-events:none;`;
  return { ghost, scrolled };
}

/**
 * Lays a picture on the page as it was drawn and returns it; the caller removes it. Under: first in the body, so the
 * page's later positioned layers (an arriving screen, transformed while it slides) paint over it while it still paints
 * over every background. Over: last, above everything.
 *
 * Each scrolled element is put back where it stood in the next animation frame, before that frame is painted: no frame
 * shows it at the top, and the page is laid out once, with the picture and the screen that replaced it, instead of once
 * here for the picture (a scroll needs a layout) and again for the screen the same task goes on to change.
 */
export function layDown({ ghost, scrolled }: Picture, under: boolean, zIndex?: number): HTMLElement {
  ghost.style.zIndex = String(zIndex ?? (under ? 0 : 40));
  if (under) document.body.prepend(ghost);
  else document.body.append(ghost);
  if (scrolled.length > 0) {
    requestAnimationFrame(() => {
      if (!ghost.isConnected) return;
      const elements = inOrder(ghost);
      for (const [place, top, left] of scrolled) elements[place]?.scrollTo({ top, left, behavior: "instant" });
    });
  }
  return ghost;
}

/**
 * Dims a picture by a black layer over it whose opacity plays `from` to `to`: the same pixels as a brightness filter of
 * 1 - opacity on the picture's opaque screen, but the compositor plays an opacity, where a filter has the whole picture
 * painted again on every frame. The layer goes with the picture.
 */
export function shadeOver(ghost: HTMLElement, [from, to]: readonly [number, number], timing: MotionTiming): void {
  const shade = ghost.ownerDocument.createElement("div");
  shade.dataset["shade"] = "";
  shade.style.cssText = "position:absolute;inset:0;background:#000;pointer-events:none;z-index:2147483647;";
  ghost.append(shade);
  shade.animate([{ opacity: from }, { opacity: to }], { ...timing, fill: "forwards" });
}

/**
 * A screen an edge swipe took away plays its own leave from where the finger let go: nothing plays another one. One the
 * page drops while that leave still runs (the phone's Settings sheet) leaves a picture that plays the rest of it.
 */
export const SWIPED = "data-swiped";
export const SWIPE_EXIT = "doriterm-swipe-exit";

/** The rest of the leave a swipe started on `element`, as a motion for its picture and how far in it is (ms). */
function restOfSwipe(element: HTMLElement): { readonly motion: LeaveMotion; readonly at: number } | null {
  const slide = element.getAnimations().find((motion) => motion.id === SWIPE_EXIT && motion.playState === "running");
  if (!(slide?.effect instanceof KeyframeEffect)) return null;
  const { duration, easing } = slide.effect.getTiming();
  return {
    motion: {
      keyframes: slide.effect.getKeyframes(),
      timing: { duration: Number(duration), easing: easing ?? "linear" },
    },
    at: Number(slide.currentTime ?? 0),
  };
}

/** An interruption starts at the drawn pose. Undo the arrival's translation and scale in the layout box
 * so the picture's first frame does not apply them twice. These surfaces never rotate or skew. */
function departure(element: HTMLElement, motion: LeaveMotion): { box: DOMRect; motion: LeaveMotion } {
  const drawn = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  const first = motion.keyframes[0];
  if (!first || !element.classList.contains("motion-arrive")) return { box: drawn, motion };
  const { transform, opacity } = style;
  const from = {
    ...first,
    ...(first["transform"] === undefined ? {} : { transform }),
    ...(first["opacity"] === undefined ? {} : { opacity }),
  };
  const next = { ...motion, keyframes: [from, ...motion.keyframes.slice(1)] };
  if (transform === "none") return { box: drawn, motion: next };
  const { a, d, e, f } = new DOMMatrixReadOnly(transform);
  const [x = 0, y = 0] = style.transformOrigin.split(" ").map(parseFloat);
  const box = new DOMRect(drawn.x - e - x * (1 - a), drawn.y - f - y * (1 - d), drawn.width / a, drawn.height / d);
  return { box, motion: next };
}

const taggedRemovals = new Map<string, Set<() => void>>();

/** Immediately cancels and removes any in-flight leaving picture registered under `tag` (#3586). */
export function cancelLeave(tag: string): void {
  const active = taggedRemovals.get(tag);
  if (active === undefined) return;
  for (const remove of active) remove();
}

/**
 * Plays a picture already taken: inserted over the page, each scrolled element put back where it stood (before the motion
 * starts, so no frame shows it at the top), and removed when its motion ends or its time is up.
 */
export function play(
  picture: Picture,
  { keyframes, timing: given, under = false, zIndex, tag, shade, onPlay }: LeaveMotion,
  at = 0,
): void {
  if (tag !== undefined) cancelLeave(tag);
  const timing = typeof given === "function" ? given() : given;
  const ghost = layDown(picture, under, zIndex);
  if (shade !== undefined) shadeOver(ghost, shade, timing);
  onPlay?.(ghost, timing);
  const motion = ghost.animate(keyframes, { ...timing, fill: "forwards" });
  motion.currentTime = at;
  // A page whose frames are not drawn (a background tab, a starved renderer) may hold the motion's end back; the picture
  // goes when the motion's own time is up either way. Whichever comes first ends the other, once: a pending timer, or a
  // motion still running on the document's timeline, would hold the picture, a whole copy of the region (B12).
  let removed = false;
  const remove = (): void => {
    if (removed) return;
    removed = true;
    if (tag !== undefined) {
      const group = taggedRemovals.get(tag);
      group?.delete(remove);
      if (group !== undefined && group.size === 0) taggedRemovals.delete(tag);
    }
    clearTimeout(timer);
    motion.cancel();
    ghost.remove();
  };
  if (tag !== undefined) {
    let group = taggedRemovals.get(tag);
    if (group === undefined) {
      group = new Set();
      taggedRemovals.set(tag, group);
    }
    group.add(remove);
  }
  const timer = setTimeout(remove, Math.max(0, timing.duration - at + 100));
  motion.finished.then(remove, remove);
}

/**
 * Takes a still copy of `region` where it stands now; the call it returns lays it over the page and plays `motion` on
 * it, so a region the page drops in between seems to leave instead of vanishing. The copy takes no input.
 */
export function pictureToLeave(region: HTMLElement, motion: LeaveMotion): () => void {
  const picture = pictureOf(region, region.getBoundingClientRect());
  return () => {
    if (picture !== null) play(picture, motion);
  };
}

/** A stack can commit its departing pictures in the same layout pass that reveals their background.
 * Waiting for a microtask in that case exposes the uncovered layer to observers in between. */
export const LeaveCommit = createContext<Set<() => void> | null>(null);

export function useLeaveCommit(): Set<() => void> {
  const pending = useRef(new Set<() => void>());
  useLayoutEffect(() => {
    for (const leave of pending.current) leave();
  });
  return pending.current;
}

/**
 * When the element in `ref` is unmounted and `plays()` still says so, its picture leaves with `motion`. The picture is
 * taken as React unmounts the component, before the element leaves the page, and played only once the element is really
 * gone: a StrictMode remount, which keeps the element, plays nothing. Under reduced motion nothing leaves: the region
 * goes at once (DESIGN.md 6, Leaving).
 */
export function useLeaveMotion(
  ref: RefObject<HTMLElement | null>,
  motion: LeaveMotion,
  plays: () => boolean = () => true,
): void {
  const pending = use(LeaveCommit);
  const latest = useStableCallback(() => ({ motion, plays }));
  useLayoutEffect(() => {
    const element = ref.current;
    const tag = latest().motion.tag;
    if (tag !== undefined && element) cancelLeave(tag);
    return () => {
      if (element === null || !element.isConnected || reducedMotion()) return;
      const swiped = element.hasAttribute(SWIPED) ? restOfSwipe(element) : null;
      if (element.hasAttribute(SWIPED) && swiped === null) return;
      const { box, motion: exit } = departure(element, latest().motion);
      const picture = pictureOf(element, box);
      if (picture === null) return;
      const leave = () => {
        if (pending && !pending.delete(leave)) return;
        if (element.isConnected || !latest().plays()) return;
        if (swiped === null) play(picture, exit);
        else play(picture, { ...latest().motion, ...swiped.motion }, swiped.at);
      };
      pending?.add(leave);
      // Also covers a stack that itself unmounted and the StrictMode setup/cleanup probe.
      queueMicrotask(leave);
    };
  }, [ref, pending, latest]);
}
