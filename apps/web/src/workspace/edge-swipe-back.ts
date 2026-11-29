import { reducedMotion, SPRING, springTiming } from "@doriface/ui";
import { type RefObject, useEffect, useRef } from "react";
import { layDown, pictureOf, SWIPED } from "./leave-motion.ts";
import { coveredPicture } from "./push-underlay.tsx";

/** How close to the screen's leading edge a swipe has to start, in CSS px (the system's own edge on iOS is ~20). */
const EDGE = 20;
/** How far a finger travels before the swipe is told apart from a scroll or a tap. */
const CLAIM = 10;
/** The screen underneath starts a third of the way in and slides into place with the finger, as on iOS. */
const PARALLAX = 0.3;
/** A release faster than this (CSS px per second) decides by its direction, whatever the distance. */
const FLICK = 500;
/**
 * A swipe moves at once: a finger held this long before it moves sideways is a long-press (a selection in the first
 * columns, #1368), and stays the program's.
 */
const HOLD = 250;
/** The window the release velocity is measured over, in ms. */
const WINDOW = 100;

export interface Sample {
  readonly x: number;
  readonly t: number;
}

/** The finger's speed at release, in CSS px per second (rightward positive), over the last WINDOW ms. */
export function releaseVelocity(samples: readonly Sample[]): number {
  const last = samples.at(-1);
  if (last === undefined) return 0;
  const first = samples.find((sample) => last.t - sample.t <= WINDOW) ?? last;
  const seconds = (last.t - first.t) / 1000;
  return seconds <= 0 ? 0 : (last.x - first.x) / seconds;
}

/** Whether a release goes back: a flick decides by its direction, otherwise past half the screen goes back. */
export function goesBack(progress: number, velocity: number): boolean {
  if (velocity > FLICK) return true;
  if (velocity < -FLICK) return false;
  return progress > 0.5;
}

interface Swipe {
  readonly x0: number;
  readonly y0: number;
  readonly width: number;
  readonly target: EventTarget | null;
  readonly samples: Sample[];
  claimed: boolean;
  x: number;
  under: HTMLElement | null;
}

const underAt = (swipe: Swipe): string => `translateX(${-PARALLAX * (swipe.width - swipe.x)}px)`;

function paint(screen: HTMLElement, swipe: Swipe): void {
  screen.style.transform = `translateX(${swipe.x}px)`;
  if (swipe.under !== null) swipe.under.style.transform = underAt(swipe);
}

/** Plays `keyframes` on `element` and removes it when they end. */
function playAndRemove(element: HTMLElement, keyframes: Keyframe[], timing: ReturnType<typeof springTiming>): void {
  const remove = (): void => element.remove();
  element.animate(keyframes, { ...timing, fill: "forwards" }).finished.then(remove, remove);
}

/** The swipe let go: the screen leaves to the trailing edge (and `back` runs) or springs back, at the finger's speed. */
function settle(screen: HTMLElement, swipe: Swipe, velocity: number, back: () => void): void {
  const { under, width, x } = swipe;
  screen.style.transform = "";
  screen.style.transition = "";
  const leaves = goesBack(x / width, velocity);
  if (reducedMotion()) {
    under?.remove();
    if (!leaves) return;
    screen.setAttribute(SWIPED, "");
    return back();
  }
  if (!leaves) {
    const timing = springTiming(SPRING.screen, x > 0 ? Math.max(0, -velocity) / x : 0);
    screen.animate([{ transform: `translateX(${x}px)` }, { transform: "none" }], timing);
    if (under !== null)
      playAndRemove(
        under,
        [{ transform: underAt(swipe) }, { transform: `translateX(${-PARALLAX * width}px)` }],
        timing,
      );
    return;
  }
  const timing = springTiming(SPRING.screen, Math.max(0, velocity) / Math.max(1, width - x));
  // Back mounts the real screen under the pictures; the one underneath goes over the page (just under the leaving one) so
  // the real screen's positioned rows never show through it before it lands.
  if (under !== null) {
    under.style.zIndex = "39";
    document.body.append(under);
  }
  const picture = pictureOf(screen);
  if (picture !== null) {
    const ghost = layDown(picture, false);
    playAndRemove(ghost, [{ transform: `translateX(${x}px)` }, { transform: `translateX(${width}px)` }], timing);
  }
  if (under !== null) playAndRemove(under, [{ transform: underAt(swipe) }, { transform: "none" }], timing);
  screen.setAttribute(SWIPED, "");
  back();
}

/**
 * Back by swiping from the leading edge of a pushed phone screen (DESIGN.md 6, Edge swipe), as an iOS app does: the
 * screen follows the finger with the screen underneath sliding in after it; a release past half way, or a flick, goes
 * back at the finger's speed, else the screen springs back. Once claimed, the swipe is the screen's own: the program
 * under the finger sees its touch cancelled; a finger held still first is a long-press and stays the program's. Touch screens only; under reduced motion it still follows the finger and
 * settles without travel.
 */
export function useEdgeSwipeBack(of: HTMLElement | null | RefObject<HTMLElement | null>, back: () => void): void {
  const latest = useRef(back);
  latest.current = back;
  useEffect(() => {
    const screen = of === null || of instanceof HTMLElement ? of : of.current;
    if (screen === null || !matchMedia("(pointer: coarse)").matches) return;
    let swipe: Swipe | null = null;
    let cancelling = false;
    const start = (event: TouchEvent): void => {
      const touch = event.touches[0];
      swipe = null;
      if (cancelling || event.touches.length !== 1 || touch === undefined) return;
      if (touch.clientX - screen.getBoundingClientRect().left > EDGE) return;
      const at = { x: touch.clientX, t: event.timeStamp };
      swipe = {
        x0: at.x,
        y0: touch.clientY,
        width: screen.clientWidth,
        target: event.target,
        samples: [at],
        claimed: false,
        x: 0,
        under: null,
      };
    };
    const move = (event: TouchEvent): void => {
      const touch = event.touches[0];
      if (swipe === null || cancelling || touch === undefined) return;
      const [dx, dy] = [touch.clientX - swipe.x0, touch.clientY - swipe.y0];
      if (!swipe.claimed) {
        const held = event.timeStamp - (swipe.samples[0]?.t ?? event.timeStamp) > HOLD;
        if (held || (Math.abs(dy) > CLAIM && Math.abs(dy) >= dx)) swipe = null;
        if (swipe === null || dx < CLAIM || dx < Math.abs(dy) * 1.2) return;
        swipe.claimed = true;
        cancelling = true;
        swipe.target?.dispatchEvent(new TouchEvent("touchcancel", { bubbles: true }));
        cancelling = false;
        const picture = coveredPicture();
        swipe.under = picture === null ? null : layDown(picture, true);
        screen.style.transition = "none";
      }
      event.preventDefault();
      event.stopPropagation();
      swipe.x = Math.max(0, dx);
      swipe.samples.push({ x: touch.clientX, t: event.timeStamp });
      paint(screen, swipe);
    };
    const end = (event: TouchEvent): void => {
      const done = swipe;
      if (done === null || cancelling) return;
      swipe = null;
      if (!done.claimed) return;
      event.preventDefault();
      event.stopPropagation();
      settle(screen, done, event.type === "touchcancel" ? -Infinity : releaseVelocity(done.samples), latest.current);
    };
    const options = { capture: true, passive: false } as const;
    screen.addEventListener("touchstart", start, { capture: true, passive: true });
    screen.addEventListener("touchmove", move, options);
    screen.addEventListener("touchend", end, options);
    screen.addEventListener("touchcancel", end, options);
    return () => {
      screen.removeEventListener("touchstart", start, { capture: true });
      screen.removeEventListener("touchmove", move, { capture: true });
      screen.removeEventListener("touchend", end, { capture: true });
      screen.removeEventListener("touchcancel", end, { capture: true });
    };
  }, [of]);
}
