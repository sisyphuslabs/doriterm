import { MOTION, reducedMotion } from "@doriface/ui";
import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { type LeaveMotion, type Picture, pictureOf, play, SWIPED } from "./leave-motion.ts";

/** How far the covered screen moves while a screen is pushed over it, as a share of its width: a third, as on iOS. */
export const PARALLAX = 0.3;
/**
 * The covered screen dims as it is covered, as on iOS, by a black shade at this opacity over it (brightness 0.85); it is
 * under an opaque screen, so no text crosses text.
 */
export const COVERED_SHADE = 0.15;

/** A screen a push covers: its picture moves a third of the way off and dims under the arriving screen. */
export const UNDER_PUSH: LeaveMotion = {
  keyframes: [{ transform: "none" }, { transform: `translateX(${-PARALLAX * 100}%)` }],
  timing: MOTION.push,
  under: true,
  shade: [0, COVERED_SHADE],
};

/** The screen the last push covered, as it was drawn: what an edge swipe shows under the screen it takes away. */
let covered: Picture | null = null;

/** Keeps a picture of `screen` as the screen a push covers; null forgets it (the covered screen is back). */
export function rememberCovered(screen: HTMLElement | null): void {
  covered = screen === null ? null : pictureOf(screen);
}

/** A copy of a picture that can be laid down while the picture itself is kept. */
function copyOf(picture: Picture): Picture | null {
  const ghost = picture.ghost.cloneNode(true);
  return ghost instanceof HTMLElement ? { ghost, scrolled: picture.scrolled } : null;
}

/** A fresh copy of the covered screen's picture, or null when no push covered one. */
export function coveredPicture(): Picture | null {
  return covered === null ? null : copyOf(covered);
}

/**
 * A screen sliding in over the one that goes. A picture of a screen (leave-motion.ts) is never one: Back's still copy of
 * the screen it takes away keeps that screen's classes, and taken for a push it laid the leaving screen's tabs under the
 * list for the length of a push, over the list once Back's own copies were gone, and kept it as the covered screen.
 */
const pushArriving = (): boolean =>
  document.querySelector(".motion-push:not([data-arrived]):not([data-leaving])") !== null;

/**
 * When the screen in `ref` is dropped for a screen pushed over it, its picture stays still under the arriving screen for
 * the length of the push, as the list stays still under a screen that Back slides off (DESIGN.md 6, Push): the push
 * never slides over an empty page. Under reduced motion the push cross-fades and nothing stays. The one picture taken
 * as the screen goes is both what the push lays under it and what Back and the edge swipe later bring back.
 */
export function useStaysUnderPush(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const element = ref.current;
    rememberCovered(null);
    return () => {
      if (element === null || !element.isConnected) return;
      const moves = !reducedMotion() && !element.hasAttribute(SWIPED);
      const picture = pictureOf(element);
      queueMicrotask(() => {
        if (element.isConnected || !pushArriving()) return;
        covered = picture;
        const under = moves && picture !== null ? copyOf(picture) : null;
        if (under !== null) play(under, UNDER_PUSH);
      });
    };
  }, [ref]);
}

/** A phone screen's root that stays under a screen pushed over it (useStaysUnderPush). */
export function PushUnderlay({ className, children }: { readonly className: string; readonly children: ReactNode }) {
  const screen = useRef<HTMLDivElement>(null);
  useStaysUnderPush(screen);
  return (
    <div ref={screen} className={className}>
      {children}
    </div>
  );
}
