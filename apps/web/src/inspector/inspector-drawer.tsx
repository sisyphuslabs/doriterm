import { MOTION } from "@doriface/ui";
import { useRef } from "react";
import { currentWidthTier } from "../layout/width-tier.ts";
import { useLeaveMotion } from "../workspace/leave-motion.ts";
import { InspectorColumn } from "./inspector-column.tsx";
import type { Inspector } from "./use-inspector.ts";

export interface InspectorDrawerProps {
  readonly inspector: Inspector;
  readonly onClose: () => void;
}

const ARRIVES =
  "motion-arrive [--arrive-duration:var(--duration-spring-screen)] [--arrive-ease:var(--ease-spring-screen)]";

/** Only a drawer closed in place slides out; leaving the medium tier drops it without playing exit motion. */
const closedInPlace = (): boolean => currentWidthTier() === "medium";

/**
 * The medium tier's inspector over the panes (600-1023 px): slides in from the trailing edge as its scrim
 * fades in, keeping the terminal at full width and mutually exclusive with the left workspace drawer.
 */
export function InspectorDrawer({ inspector, onClose }: InspectorDrawerProps) {
  const scrim = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useLeaveMotion(scrim, { keyframes: [{ opacity: 1 }, { opacity: 0 }], timing: () => MOTION.sheetOut }, closedInPlace);
  useLeaveMotion(
    panel,
    { keyframes: [{ transform: "none" }, { transform: "translateX(100%)" }], timing: () => MOTION.sheetOut },
    closedInPlace,
  );
  return (
    <>
      <button
        ref={scrim}
        type="button"
        aria-hidden="true"
        tabIndex={-1}
        className={`${ARRIVES} absolute inset-0 z-30 bg-black/30 [--arrive-from:none]`}
        onClick={onClose}
      />
      <div
        ref={panel}
        data-inspector-drawer
        className={`${ARRIVES} absolute top-(--safe-top) right-(--safe-right) bottom-(--safe-bottom) z-40 flex w-[min(22rem,calc(100vw-var(--sidebar-rail-width)-1rem))] [--arrive-from:translateX(100%)]`}
      >
        <InspectorColumn inspector={inspector} drawer onClose={onClose} />
      </div>
    </>
  );
}
