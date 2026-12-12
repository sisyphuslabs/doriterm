import type { Page } from "@playwright/test";

/**
 * Calls `sample` once, in the first frame in which `ready()` holds. Both run in a ResizeObserver callback on a probe
 * resized every animation frame, so after every animation-frame callback of that frame and before its paint (as
 * tab-switch-paint.e2e.ts samples).
 */
export type FirstFrame = (ready: () => boolean, sample: () => void) => void;

/** Defines window.__firstFrame, a FirstFrame, in the page; a page function calls it to start sampling. */
export async function installFirstFrame(page: Page): Promise<void> {
  await page.evaluate(() => {
    Reflect.set(window, "__firstFrame", ((ready, sample) => {
      const probe = document.createElement("div");
      probe.style.cssText = "position:fixed;left:-10px;top:-10px;height:1px;pointer-events:none";
      document.body.appendChild(probe);
      let frame = 0;
      let on = true;
      new ResizeObserver(() => {
        if (!on || !ready()) return;
        on = false;
        probe.remove();
        sample();
      }).observe(probe);
      const tick = (): void => {
        frame += 1;
        probe.style.width = `${1 + (frame % 2)}px`;
        if (on) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }) satisfies FirstFrame);
  });
}
