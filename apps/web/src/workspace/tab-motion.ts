import { DURATION, reducedMotion } from "@doriface/ui";
import { type RefObject, useLayoutEffect } from "react";
import type { PhoneSection } from "./phone-route.ts";

/**
 * The phone tab bar's motion (#3459 P2): the selection pill travelling to the tab pressed, and the content under the bar
 * arriving. Travel is a transform animation only, so the compositor plays it at the screen's rate (120 Hz on a ProMotion
 * PWA) with no requestAnimationFrame. The curve is the one design 3.2 proposes for travel (launch ratio 0.94 at 60 Hz,
 * B16), at 200 ms; it becomes a motion token with ticket U1.
 */
export const TAB_TRAVEL = { duration: 200, easing: "cubic-bezier(0.22, 0.61, 0.12, 1)" } as const;

/**
 * Every move of the pill has a target and a generation (the Rex rule): a press while it travels retargets from where it
 * is drawn now, never from where it was going, and a late end of an older move settles nothing. The state outlives the
 * bar: the Devices tab draws its bar on another screen, so the bar is rebuilt mid-switch and the new one picks the move
 * up where the old one left it.
 */
interface Travel {
  gen: number;
  anim: Animation | null;
  /** Where the pill was drawn when its bar went away, and when; a bar built right after carries the move on from it. */
  left: { readonly x: number; readonly at: number } | null;
}

/** One travel per bar (the lists' bar, a space's bar), so a bar never carries on another bar's pill. */
const travels = new Map<string, Travel>();
const travelOf = (bar: string): Travel => {
  const known = travels.get(bar);
  if (known !== undefined) return known;
  const made: Travel = { gen: 0, anim: null, left: null };
  travels.set(bar, made);
  return made;
};

/** A bar rebuilt within this long of the last one going away is the same bar across a tab switch. */
const CARRY_MS = 400;

const drawnX = (pill: HTMLElement): number => {
  const parent = pill.offsetParent;
  return pill.getBoundingClientRect().left - (parent === null ? 0 : parent.getBoundingClientRect().left);
};

/** Where `element`'s layout box sits in `pill`'s positioned parent: offsets, so a pressed face's scale does not move it. */
function layoutOffset(element: HTMLElement, pill: HTMLElement): { readonly x: number; readonly y: number } {
  let x = 0;
  let y = 0;
  for (let at: Element | null = element; at instanceof HTMLElement && at !== pill.offsetParent; at = at.offsetParent) {
    x += at.offsetLeft;
    y += at.offsetTop;
  }
  return { x, y };
}

/** Puts the pill behind `icon`, travelling from where it is drawn now; `animate` false places it (a resize, a first draw). */
export function movePill(bar: string, pill: HTMLElement, icon: HTMLElement, animate: boolean): void {
  const travel = travelOf(bar);
  const at = layoutOffset(icon, pill);
  const to = at.x + (icon.offsetWidth - pill.offsetWidth) / 2;
  pill.style.top = `${at.y + (icon.offsetHeight - pill.offsetHeight) / 2}px`;
  const gen = ++travel.gen;
  // A move starts where the pill is drawn this frame (mid-travel, the animated value), or where the bar it replaces drew
  // it; only a pill never placed has nowhere to start from.
  const carried = travel.left !== null && performance.now() - travel.left.at < CARRY_MS ? travel.left.x : null;
  const from = carried ?? (pill.style.transform === "" ? to : drawnX(pill));
  travel.left = null;
  travel.anim?.cancel();
  travel.anim = null;
  pill.style.transform = `translateX(${to}px)`;
  if (!animate || Math.abs(from - to) < 0.5) return;
  const reduce = reducedMotion();
  // Under Reduce Motion the pill does not travel: it shows at its new place with a short fade.
  const anim = reduce
    ? pill.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DURATION.micro, easing: "linear" })
    : pill.animate([{ transform: `translateX(${from}px)` }, { transform: `translateX(${to}px)` }], TAB_TRAVEL);
  travel.anim = anim;
  // Only the newest move clears itself: an older one finishing late leaves the newer one alone.
  anim.addEventListener("finish", () => {
    if (gen === travel.gen) travel.anim = null;
  });
}

/** The bar is going away: remember where its pill is drawn, so a bar built for the next tab travels on from there. */
export function leavePill(bar: string, pill: HTMLElement): void {
  const travel = travelOf(bar);
  travel.left = { x: drawnX(pill), at: performance.now() };
  travel.anim?.cancel();
  travel.anim = null;
}

/** The section a tab press asked for, and when; the content that shows it arrives with motion, once. */
let pressed: { readonly section: PhoneSection; readonly at: number } | null = null;

export const pressTab = (section: PhoneSection): void => {
  pressed = { section, at: performance.now() };
};

const arrivals = new WeakMap<HTMLElement, Animation>();

/**
 * The content under the bar arriving after a tab press: a short fade and rise that never holds a second press. A press
 * during it starts the next arrival from the content's opacity and place as drawn now (no queue, no jump back).
 */
export function useTabArrival(ref: RefObject<HTMLElement | null>, section: PhoneSection | null): void {
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null || section === null || pressed === null || pressed.section !== section) return;
    const fresh = performance.now() - pressed.at < CARRY_MS;
    pressed = null;
    if (!fresh) return;
    const previous = arrivals.get(element);
    let opacity = 0.4;
    let rise = 6;
    if (previous !== undefined && previous.playState === "running") {
      const style = getComputedStyle(element);
      opacity = Number(style.opacity);
      rise = new DOMMatrixReadOnly(style.transform === "none" ? undefined : style.transform).m42;
      previous.cancel();
    }
    const frames = reducedMotion()
      ? [{ opacity }, { opacity: 1 }]
      : [
          { opacity, transform: `translateY(${rise}px)` },
          { opacity: 1, transform: "translateY(0)" },
        ];
    arrivals.set(element, element.animate(frames, TAB_TRAVEL));
  }, [ref, section]);
}
