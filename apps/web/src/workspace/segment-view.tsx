import { type ReactNode, useLayoutEffect, useRef } from "react";
import { animateSegmentPanel } from "./tab-motion.ts";

/**
 * The view under a segmented control, in normal flow (its height is the shown view's own): a switch comes in from the
 * side of the segment picked, following the control's sliding thumb (tab-motion.ts). For views that need no kept state,
 * such as Devices' List and Map; a space's views keep theirs in TabPanel.
 */
export function SegmentView({
  activeKey,
  order,
  grow = false,
  children,
}: {
  readonly activeKey: string;
  /** The keys in their segmented control's order. */
  readonly order: readonly string[];
  /** Takes the room left under the control, for a view that fills it (the phone's Devices map). */
  readonly grow?: boolean;
  readonly children: ReactNode;
}) {
  const view = useRef<HTMLDivElement>(null);
  const previous = useRef(activeKey);
  useLayoutEffect(() => {
    if (previous.current === activeKey) return;
    const direction = order.indexOf(activeKey) > order.indexOf(previous.current) ? 1 : -1;
    previous.current = activeKey;
    if (view.current !== null) animateSegmentPanel(view.current, direction);
  }, [activeKey, order]);
  return (
    <div
      ref={view}
      data-slot="segment-view"
      data-view={activeKey}
      className={grow ? "flex min-h-0 min-w-0 flex-1 flex-col" : "flex min-w-0 flex-col"}
    >
      {children}
    </div>
  );
}
