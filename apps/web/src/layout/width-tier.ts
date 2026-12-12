import { useSyncExternalStore } from "react";
import { MEDIUM_MIN, WIDE_MIN } from "./tier-edges.ts";
import { windowResize } from "./window-resize.ts";

export { MEDIUM_MIN, WIDE_MIN };

/**
 * The shell's three widths (design proposal section 4): compact is the phone shell (a phone, an iPad's 1/3 Split View,
 * a folded foldable), medium is the desktop shell with its sidebar as a rail (an iPad in portrait, a foldable open),
 * wide is the desktop shell as it is (an iPad in landscape, a desktop).
 */
export type WidthTier = "compact" | "medium" | "wide";

export interface TierInput {
  /** The window's width, CSS px. */
  readonly width: number;
  /** The screen's size, CSS px: unlike the window, a soft keyboard never shrinks it. */
  readonly screen: { readonly width: number; readonly height: number };
  /** Whether the primary pointer is a finger. */
  readonly coarse: boolean;
}

/**
 * The tier of a window. A touch screen whose short side is under 600 is a phone, and stays the phone shell turned on
 * its side, so rotating keeps its keys bar and its split focus (P9); a mouse window of the same width is medium.
 */
export function widthTier({ width, screen, coarse }: TierInput): WidthTier {
  if (width < MEDIUM_MIN) return "compact";
  if (coarse && Math.min(screen.width, screen.height) < MEDIUM_MIN) return "compact";
  return width < WIDE_MIN ? "medium" : "wide";
}

const COARSE = "(pointer: coarse)";

interface WindowShape {
  readonly tier: WidthTier;
  readonly portrait: boolean;
  readonly coarse: boolean;
}

/**
 * The window's shape, read once and again only after a resize or a pointer change. Reading the window's size lays the
 * page out when it has changed, and every component that follows the tier asks for it on every render: read on each
 * ask, a phone laid its page out several times in the middle of one screen change. A live change of the width (an iPad's
 * Split View divider, Stage Manager, a desktop window's edge) keeps the shape it started with until it settles, so a
 * sweep across the tiers swaps the shell once, at its end, and never for a width it only passed (#3459 P1).
 */
let shape: WindowShape | null = null;
let watching = false;
const listeners = new Set<() => void>();

function changed(): void {
  if (windowResize().shapeHeld) return;
  shape = null;
  for (const listener of listeners) listener();
}

function shapeNow(): WindowShape {
  if (shape !== null) return shape;
  if (!watching) watch();
  const coarse = matchMedia(COARSE).matches;
  shape = {
    tier: widthTier({
      width: window.innerWidth,
      screen: { width: window.screen.width, height: window.screen.height },
      coarse,
    }),
    portrait: window.innerHeight > window.innerWidth,
    coarse,
  };
  return shape;
}

function watch(): void {
  watching = true;
  const resize = windowResize();
  resize.onShape(changed);
  resize.onImmediate(changed);
  matchMedia(COARSE).addEventListener("change", changed);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The window's tier now, outside React (a picture deciding whether it leaves, leave-motion.ts). */
export const currentWidthTier = (): WidthTier => shapeNow().tier;

/** The window's tier, following resizes, rotation, folding and a pointer change. */
export function useWidthTier(): WidthTier {
  return useSyncExternalStore(subscribe, currentWidthTier);
}

const portrait = (): boolean => shapeNow().portrait;

const coarse = (): boolean => shapeNow().coarse;

/** Whether the primary pointer is a finger: a touch tablet's shell follows the design photo (#3319). */
export function useCoarsePointer(): boolean {
  return useSyncExternalStore(subscribe, coarse);
}

/** Whether the window is taller than it is wide. */
export function usePortrait(): boolean {
  return useSyncExternalStore(subscribe, portrait);
}
