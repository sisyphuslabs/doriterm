import { MOTION, reducedMotion } from "@doriface/ui";
import { useLayoutEffect, useRef } from "react";
import type { WidthTier } from "./width-tier.ts";

export interface ShellLanding {
  readonly keyframes: readonly Keyframe[];
  readonly duration: number;
  readonly easing: string;
}

/**
 * How the shell lands when a settled window resize swaps it between the phone and the desktop (#3581, Rex's rule 3:
 * one motion at the settle, none per frame). Only opacity moves: the terminal grid has just fitted its final box, so
 * a scale or a slide would draw it at a size it no longer has. The two desktop tiers share one shell and swap nothing.
 */
export function shellLanding(from: WidthTier | null, to: WidthTier, reduced: boolean): ShellLanding | null {
  if (from === null || reduced) return null;
  if ((from === "compact") === (to === "compact")) return null;
  return { keyframes: [{ opacity: 0 }, { opacity: 1 }], ...MOTION.layout };
}

/** Plays the landing on the app's root once per shell swap; the first render lands as it is. */
export function useShellLanding(tier: WidthTier): void {
  const last = useRef<WidthTier | null>(null);
  useLayoutEffect(() => {
    const landing = shellLanding(last.current, tier, reducedMotion());
    last.current = tier;
    if (landing === null) return;
    document.getElementById("root")?.animate([...landing.keyframes], {
      duration: landing.duration,
      easing: landing.easing,
    });
  }, [tier]);
}
