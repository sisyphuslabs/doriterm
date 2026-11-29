import { MOTION } from "@doriface/ui";
import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { type LeaveMotion, type Picture, pictureOf, useLeaveMotion } from "./leave-motion.ts";

/** A screen a push covers: its picture lies still under the arriving screen for the length of the push. */
export const UNDER_PUSH: LeaveMotion = {
  keyframes: [{ transform: "none" }, { transform: "none" }],
  timing: MOTION.push,
  under: true,
};

/** The screen the last push covered, as it was drawn: what an edge swipe shows under the screen it takes away. */
let covered: Picture | null = null;

/** Keeps a picture of `screen` as the screen a push covers; null forgets it (the covered screen is back). */
export function rememberCovered(screen: HTMLElement | null): void {
  covered = screen === null ? null : pictureOf(screen);
}

/** A fresh copy of the covered screen's picture, or null when no push covered one. */
export function coveredPicture(): Picture | null {
  if (covered === null) return null;
  const ghost = covered.ghost.cloneNode(true);
  return ghost instanceof HTMLElement ? { ghost, scrolled: covered.scrolled } : null;
}

const pushArriving = (): boolean => document.querySelector(".motion-push:not([data-arrived])") !== null;

/**
 * When the screen in `ref` is dropped for a screen pushed over it, its picture stays still under the arriving screen for
 * the length of the push, as the list stays still under a screen that Back slides off (DESIGN.md 6, Push): the push
 * never slides over an empty page. Under reduced motion the push cross-fades and nothing stays.
 */
export function useStaysUnderPush(ref: RefObject<HTMLElement | null>): void {
  useLeaveMotion(ref, UNDER_PUSH, pushArriving);
  useLayoutEffect(() => {
    const element = ref.current;
    rememberCovered(null);
    return () => {
      if (element === null || !element.isConnected) return;
      const picture = pictureOf(element);
      queueMicrotask(() => {
        if (!element.isConnected && pushArriving()) covered = picture;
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
