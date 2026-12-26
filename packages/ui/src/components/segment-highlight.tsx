import { useLayoutEffect, useRef } from "react";
import { cn } from "../lib/cn.ts";
import { MOTION, reducedMotion } from "../lib/motion.ts";

/** Keep each highlight in its button's box. Only the selected one paints. The previous
 * box still has its live transform when a second pick interrupts the first slide. */
export function useSegmentHighlight(value: string) {
  const selected = useRef<HTMLSpanElement>(null);
  const previous = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const from = previous.current;
    const to = selected.current;
    previous.current = to;
    if (!from?.isConnected || !to || from === to || !to.animate) return;
    const start = from.getBoundingClientRect();
    for (const motion of from.getAnimations()) motion.cancel();
    if (reducedMotion() || !start.width || !start.height) return;
    const end = to.getBoundingClientRect();
    if (!end.width || !end.height) return;
    const move = `translate(${start.left - end.left}px, ${start.top - end.top}px)`;
    const size = `scale(${start.width / end.width}, ${start.height / end.height})`;
    // While the highlight travels, it alone paints the fill. Once it arrives the
    // selected button owns its background again, also when motion is interrupted.
    to.dataset["sliding"] = "";
    const slide = to.animate([{ transform: `${move} ${size}` }, { transform: "none" }], MOTION.layout);
    const settle = () => {
      if (!to.getAnimations().length) delete to.dataset["sliding"];
    };
    slide.addEventListener("finish", settle, { once: true });
    slide.addEventListener("cancel", settle, { once: true });
  }, [value]);
  return (choice: string, className: string) => (
    <span
      ref={choice === value ? selected : null}
      aria-hidden
      data-slot="segment-highlight"
      className={cn(
        "pointer-events-none absolute inset-0 -z-10 origin-top-left",
        choice !== value && "invisible",
        className,
      )}
    />
  );
}
