import { MOTION, type MotionTiming } from "@doriface/ui";
import type { PointerKind } from "../layout/pointer-kind.ts";
export { LAYOUT_MOVE, layoutMoveStarted } from "../layout/layout-move.ts";

/**
 * DESIGN.md section 6: splits, closes, zooms and pane moves animate on every pointer: on touch over 240 ms on
 * `--ease-standard`, on desktop over 200 ms on `--ease-layout` (#3459 U2; desktop snapped before, as herdr-app does).
 * Touch is the input that asked, not the device (#3459 P1): a finger on a touchscreen laptop uses touch timing, a
 * trackpad or mouse on an iPad uses desktop layout timing. Before any pointer event (a key from a hardware keyboard),
 * the primary pointer decides.
 */
export function layoutMotion(pointer: PointerKind | null, matches: (query: string) => boolean): MotionTiming {
  const touch = pointer === null ? matches("(pointer: coarse)") : pointer === "touch";
  return touch ? MOTION.split : MOTION.layout;
}
