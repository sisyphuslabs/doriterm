import { MOTION, reducedMotion } from "@doriface/ui";
import { layDown, pictureToLeave } from "./leave-motion.ts";
import { COVERED_DIM, coveredPicture, PARALLAX } from "./push-underlay.tsx";

const moves = (): boolean => matchMedia("(pointer: coarse)").matches && !reducedMotion();

/**
 * Goes back at once, as before (the history pops in this same call, so a double tap still pops once, #2229, and the
 * screen underneath restores its scroll on its first frame, #1553), and slides a still copy of the screen that was left
 * off to the trailing edge over it, while the picture of the screen it covered comes back from a third of the way in,
 * dimmed, as on iOS (the push played backwards). `from` is any element inside the leaving screen; its `.motion-arrive`
 * root is the screen. Without touch, or under reduced motion, Back is only the pop.
 */
export function backWithMotion(from: Element | null, go: () => void): void {
  const screen = from?.closest(".motion-arrive");
  if (!(screen instanceof HTMLElement) || !moves()) return go();
  const leave = pictureToLeave(screen, {
    keyframes: [{ transform: "translateX(0)" }, { transform: "translateX(100%)" }],
    timing: MOTION.back,
  });
  // Taken before the pop: the screen coming back forgets the picture as it mounts.
  const covered = coveredPicture();
  go();
  leave();
  if (covered !== null) {
    // Over the page, just under the leaving copy (as the edge swipe lays it), so the real screen's positioned rows never
    // show through it before it lands.
    const under = layDown(covered, false);
    under.style.zIndex = "39";
    const remove = (): void => under.remove();
    under
      .animate(
        [
          { transform: `translateX(${-PARALLAX * 100}%)`, filter: COVERED_DIM },
          { transform: "none", filter: "none" },
        ],
        { ...MOTION.back, fill: "forwards" },
      )
      .finished.then(remove, remove);
    setTimeout(remove, MOTION.back.duration + 100);
  }
}
