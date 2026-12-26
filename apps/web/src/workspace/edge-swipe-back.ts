import { reducedMotion, SPRING, springTiming, useCommittedRef } from "@doriface/ui";
import { type RefObject, useEffect } from "react";
import { SWIPED, SWIPE_EXIT } from "./leave-motion.ts";
import { motionsOf } from "./motion-target.ts";
import { PARALLAX } from "./push-motion.ts";
import { type PeekBack, usePeekBack } from "./peek-back.ts";

/** How close to the screen's leading edge a swipe has to start, in CSS px (the system's own edge on iOS is ~20). */
const EDGE = 20;
/** How far a finger travels before the swipe is told apart from a scroll or a tap. */
const CLAIM = 10;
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

/**
 * Interactive controls near the leading edge (such as the header's `<` Back button) keep their native touch so tapping
 * still fires `click` on iOS Safari. wterm's hidden input `<textarea>` sits on the cursor cell (often columns 0-1) and
 * is not a tapped control.
 */
const INTERACTIVE =
  'button, a[href], input, select, label, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [contenteditable]';

function isInteractiveTarget(target: EventTarget | null): boolean {
  const element = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  if (element === null) return false;
  if (element.closest(INTERACTIVE) !== null) return true;
  const textarea = element.closest("textarea");
  return textarea !== null && textarea.closest(".wterm") === null;
}

const isInactiveLayer = (screen: HTMLElement): boolean =>
  screen.closest('[data-push-layer]:not([data-push-layer="current"])') !== null;

interface Swipe {
  x0: number;
  readonly y0: number;
  readonly width: number;
  readonly target: EventTarget | null;
  readonly samples: Sample[];
  claimed: boolean;
  popped: boolean;
  x: number;
  under: HTMLElement | null;
}

const underAt = (swipe: Swipe): string => `translateX(${-PARALLAX * (swipe.width - swipe.x)}px)`;

function paint(screen: HTMLElement, swipe: Swipe): void {
  screen.style.transform = `translateX(${swipe.x}px)`;
  if (swipe.under !== null) swipe.under.style.transform = underAt(swipe);
}

/**
 * A swipe that starts while the last one's spring still plays takes the screen where it is drawn, not where the finger
 * is: it follows the finger from there, and the last swipe's end no longer hides the screen under it. From the claim on,
 * the finger at `fingerX` is anchored to the screen where it is drawn, so the claiming move itself moves it nowhere.
 */
function grab(screen: HTMLElement, swipe: Swipe, fingerX: number): void {
  const moves = motionsOf(screen);
  moves.retarget();
  const drawn = new DOMMatrixReadOnly(getComputedStyle(screen).transform).m41;
  moves.rest();
  if (drawn > 0) swipe.x0 = fingerX - drawn;
}

/** The screen under the finger is the finger's from now on: a spring of the last swipe that still plays on it stops. */
function takeUnder(under: HTMLElement): void {
  const moves = motionsOf(under);
  moves.retarget();
  moves.rest();
}

/**
 * The swipe let go: the screen leaves to the trailing edge (and `back` runs) or springs back, at the finger's speed. Both
 * are the real screens: Back makes the one underneath the current screen and keeps the one leaving until its slide ends
 * (push-stack.tsx), so these motions play on to their end on the same elements.
 */
function settle(screen: HTMLElement, swipe: Swipe, velocity: number, back: () => void, peek: PeekBack | null): void {
  const { under, width, x } = swipe;
  screen.style.transform = "";
  screen.style.transition = "";
  if (under !== null) under.style.transform = "";
  const leaves = goesBack(x / width, velocity);
  if (reducedMotion()) {
    if (!leaves) return peek?.hide();
    screen.setAttribute(SWIPED, "");
    return back();
  }
  const moves = motionsOf(screen);
  if (!leaves) {
    const timing = springTiming(SPRING.screen, x > 0 ? Math.max(0, -velocity) / x : 0);
    moves.play(screen.animate([{ transform: `translateX(${x}px)` }, { transform: "none" }], timing));
    if (under === null) return;
    const covered = under.animate(
      [{ transform: underAt(swipe) }, { transform: `translateX(${-PARALLAX * width}px)` }],
      {
        ...timing,
        fill: "forwards",
      },
    );
    // A swipe that grabs the screen again before it is back takes the screen under it too: this end hides nothing.
    moves.whenDone(moves.generation, [motionsOf(under).play(covered)], () => peek?.hide());
    return;
  }
  const timing = springTiming(SPRING.screen, Math.max(0, velocity) / Math.max(1, width - x));
  moves.play(
    screen.animate([{ transform: `translateX(${x}px)` }, { transform: `translateX(${width}px)` }], {
      ...timing,
      id: SWIPE_EXIT,
      fill: "forwards",
    }),
  );
  if (under !== null)
    motionsOf(under).play(under.animate([{ transform: underAt(swipe) }, { transform: "none" }], timing));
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
  const latest = useCommittedRef(back);
  const peek = useCommittedRef(usePeekBack());
  useEffect(() => {
    const screen = of === null || of instanceof HTMLElement ? of : of.current;
    if (screen === null || !matchMedia("(pointer: coarse)").matches) return;
    let swipe: Swipe | null = null;
    let cancelling = false;
    const start = (event: TouchEvent): void => {
      const touch = event.touches[0];
      swipe = null;
      if (cancelling || event.touches.length !== 1 || touch === undefined) return;
      if (isInactiveLayer(screen)) return;
      if (touch.clientX - screen.getBoundingClientRect().left > EDGE) return;
      if (isInteractiveTarget(event.target)) return;
      // Claim leading-edge touchstart before iOS WebKit's native edge-swipe back gesture can engage and race
      // settle() -> back() with a second history pop (#3593).
      if (event.cancelable) event.preventDefault();
      const at = { x: touch.clientX, t: event.timeStamp };
      swipe = {
        x0: at.x,
        y0: touch.clientY,
        width: screen.clientWidth,
        target: event.target,
        samples: [at],
        claimed: false,
        popped: false,
        x: 0,
        under: null,
      };
    };
    const move = (event: TouchEvent): void => {
      const touch = event.touches[0];
      if (swipe === null || swipe.popped || cancelling || touch === undefined) return;
      const [dx, dy] = [touch.clientX - swipe.x0, touch.clientY - swipe.y0];
      if (!swipe.claimed) {
        const held = event.timeStamp - (swipe.samples[0]?.t ?? event.timeStamp) > HOLD;
        if (held || (Math.abs(dy) > CLAIM && Math.abs(dy) >= dx)) swipe = null;
        if (swipe === null || dx < CLAIM || dx < Math.abs(dy) * 1.2) return;
        swipe.claimed = true;
        cancelling = true;
        swipe.target?.dispatchEvent(new TouchEvent("touchcancel", { bubbles: true }));
        cancelling = false;
        grab(screen, swipe, touch.clientX);
        swipe.under = peek.current?.show() ?? null;
        if (swipe.under !== null) takeUnder(swipe.under);
        screen.style.transition = "none";
      }
      event.preventDefault();
      event.stopPropagation();
      // Read again: a claim that grabbed a moving screen has just anchored x0 to where it is drawn.
      swipe.x = Math.max(0, touch.clientX - swipe.x0);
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
      if (done.popped) return;
      const velocity = event.type === "touchcancel" ? -Infinity : releaseVelocity(done.samples);
      settle(screen, done, velocity, latest.current, peek.current);
    };
    // If a native history pop lands while this swipe is in flight, clear our inline drag transforms and skip calling
    // back() again on release so one swipe never pops two screens (#3593).
    const onPopState = (): void => {
      if (swipe === null) return;
      swipe.popped = true;
      screen.style.transform = "";
      screen.style.transition = "";
      if (swipe.under !== null) swipe.under.style.transform = "";
    };
    const view = screen.ownerDocument?.defaultView ?? window;
    const options = { capture: true, passive: false } as const;
    screen.addEventListener("touchstart", start, options);
    screen.addEventListener("touchmove", move, options);
    screen.addEventListener("touchend", end, options);
    screen.addEventListener("touchcancel", end, options);
    view.addEventListener("popstate", onPopState);
    return () => {
      screen.removeEventListener("touchstart", start, { capture: true });
      screen.removeEventListener("touchmove", move, { capture: true });
      screen.removeEventListener("touchend", end, { capture: true });
      screen.removeEventListener("touchcancel", end, { capture: true });
      view.removeEventListener("popstate", onPopState);
    };
  }, [of, latest, peek]);
}
