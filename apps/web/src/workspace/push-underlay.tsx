import { MOTION } from "@doriface/ui";
import { type ReactNode, type RefObject, useRef } from "react";
import { type LeaveMotion, useLeaveMotion } from "./leave-motion.ts";

/** A screen a push covers: its picture lies still under the arriving screen for the length of the push. */
export const UNDER_PUSH: LeaveMotion = {
  keyframes: [{ transform: "none" }, { transform: "none" }],
  timing: MOTION.push,
  under: true,
};

const pushArriving = (): boolean => document.querySelector(".motion-push:not([data-arrived])") !== null;

/**
 * When the screen in `ref` is dropped for a screen pushed over it, its picture stays still under the arriving screen for
 * the length of the push, as the list stays still under a screen that Back slides off (DESIGN.md 6, Push): the push
 * never slides over an empty page. Under reduced motion the push cross-fades and nothing stays.
 */
export function useStaysUnderPush(ref: RefObject<HTMLElement | null>): void {
  useLeaveMotion(ref, UNDER_PUSH, pushArriving);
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
