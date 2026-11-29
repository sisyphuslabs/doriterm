import { MOTION, type MotionTiming } from "@doriface/ui";

/** DESIGN.md section 6: splits and pane moves animate on touch (240 ms `--ease-standard`) and snap on desktop (herdr-app). */
export function layoutMotion(matches: (query: string) => boolean): MotionTiming | null {
  return matches("(pointer: coarse)") ? MOTION.split : null;
}
