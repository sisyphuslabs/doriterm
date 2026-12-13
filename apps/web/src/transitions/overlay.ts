import { MOTION, useSurfaceRef } from "@doriface/ui";
import { useRef } from "react";
import { currentWidthTier } from "../layout/width-tier.ts";
import { useLeaveMotion } from "../workspace/leave-motion.ts";

const DRAWER =
  "motion-arrive [--arrive-duration:var(--duration-spring-screen)] [--arrive-ease:var(--ease-spring-screen)]";

const placements = {
  settings: { origin: "route", exit: "scale(0.97)" },
  palette: { origin: "panel", exit: "scale(0.97)" },
  leading: { origin: "edge", exit: "translateX(-100%)" },
  trailing: { origin: "edge", exit: "translateX(100%)" },
} as const;

/** A drawer dropped by a tier change does not leave a picture over the next layout. */
const closedInPlace = (): boolean => currentWidthTier() === "medium";

/** The backdrop leaves below its panel. A new opening cancels the previous pair by identity. */
export function useOverlayTransition(side: keyof typeof placements, left?: () => boolean) {
  const { origin, exit } = placements[side];
  const drawer = origin === "edge";
  const plays = drawer ? closedInPlace : left;
  const backdrop = useRef<HTMLElement>(null);
  const scrim = (node: HTMLElement | null) => {
    backdrop.current = node;
  };
  const panel = useRef<HTMLDivElement>(null);
  const surface = useSurfaceRef(origin, panel);
  useLeaveMotion(
    backdrop,
    {
      tag: side + "-backdrop",
      keyframes: [{ opacity: 1 }, { opacity: 0 }],
      timing: () => MOTION.sheetOut,
    },
    plays,
  );
  useLeaveMotion(
    panel,
    {
      tag: side,
      keyframes: drawer
        ? [{ transform: "none" }, { transform: exit }]
        : [
            { opacity: 1, transform: "none" },
            { opacity: 0, transform: exit },
          ],
      timing: () => MOTION.sheetOut,
    },
    plays,
  );
  return { scrim, surface, panel, arrival: drawer ? DRAWER : "motion-arrive" };
}
