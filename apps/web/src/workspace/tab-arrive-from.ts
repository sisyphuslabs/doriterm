import { motionTiming, reducedMotion } from "@doriface/ui";

/** How many frames to wait for the new tab to be drawn before giving its arrival up. */
const DRAW_FRAMES = 60;

/**
 * Plays a pane becoming tab `key`: once the strip draws that tab, it travels from where the pane was (`from`, the
 * pane's top-left corner in the viewport) into its place, on the split tokens (DESIGN.md 6), so the person sees which
 * tab the pane became. Under reduced motion it only cross-fades in place. The timing comes from motion.ts, never from
 * the stylesheet: a production build writes --duration-split as .24s, which a number read takes for 0.24 ms.
 */
export function arriveFrom(key: string, from: { readonly x: number; readonly y: number }): void {
  let waited = 0;
  const play = (): void => {
    const tab = document.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(key)}"]`);
    if (tab === null) {
      waited += 1;
      if (waited < DRAW_FRAMES) requestAnimationFrame(play);
      return;
    }
    const to = tab.getBoundingClientRect();
    const timing = motionTiming("split", "enter");
    const frames = reducedMotion()
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [
          { transform: `translate(${from.x - to.left}px, ${from.y - to.top}px)`, opacity: 0.4 },
          { transform: "none", opacity: 1 },
        ];
    tab.dataset["movedIn"] = "";
    const motion = tab.animate(frames, timing);
    void motion.finished.catch(() => undefined).then(() => delete tab.dataset["movedIn"]);
  };
  requestAnimationFrame(play);
}
