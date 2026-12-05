import { MOTION, type MotionTiming } from "@doriface/ui";
import type { PointerKind } from "../layout/pointer-kind.ts";

/**
 * DESIGN.md section 6: splits and pane moves animate on touch (240 ms `--ease-standard`) and snap on desktop (herdr-app).
 * Touch is the input that asked, not the device (#3459 P1): a finger on a touchscreen laptop animates, a trackpad on an
 * iPad snaps. Before any pointer event (a key from a hardware keyboard), the primary pointer decides.
 */
export function layoutMotion(pointer: PointerKind | null, matches: (query: string) => boolean): MotionTiming | null {
  const touch = pointer === null ? matches("(pointer: coarse)") : pointer === "touch";
  return touch ? MOTION.split : null;
}
