import { MOTION } from "@doriface/ui";
import { type ReactNode, type RefObject, useRef } from "react";
import { useLeaveMotion } from "./leave-motion.ts";

const pushArriving = (): boolean => document.querySelector(".motion-push:not([data-arrived])") !== null;

/**
 * When the screen in `ref` is dropped for a screen pushed over it, its picture stays still under the arriving screen for
 * the length of the push, as the list stays still under a screen that Back slides off (DESIGN.md 6, Push): the push
 * never slides over an empty page. Under reduced motion the push cross-fades and nothing stays.
 */
export function useStaysUnderPush(ref: RefObject<HTMLElement | null>): void {
  useLeaveMotion(
    ref,
    { keyframes: [{ transform: "none" }, { transform: "none" }], timing: MOTION.push, under: true },
    pushArriving,
  );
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
