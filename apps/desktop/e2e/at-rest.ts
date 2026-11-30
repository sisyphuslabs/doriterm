import type { Page } from "@playwright/test";

/**
 * Waits until nothing on the page is moving, as apps/web/e2e/at-rest.ts does for the web specs (this tsconfig cannot
 * reach that file). The sidebar and the content beside it slide when the sidebar is shown or hidden (#3032), so a
 * region or a box read right after the toggle is not where it rests. Each pass waits two frames (so the commit a click
 * scheduled has drawn and any motion it started is running), then every finite animation and transition to its end,
 * finished or cancelled, until a pass finds none. Endless ones (a spinner) are not waited on.
 */
export async function atRest(page: Page): Promise<void> {
  await page.evaluate(async () => {
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- each pass waits for the frames the last one's motion drew
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const moving = document
        .getAnimations()
        .filter(
          (motion) =>
            motion.playState === "running" && Number.isFinite(motion.effect?.getComputedTiming().endTime ?? Infinity),
        );
      if (moving.length === 0) return;
      // oxlint-disable-next-line no-await-in-loop -- a motion that ends can start the next one
      await Promise.all(moving.map((motion) => motion.finished.catch(() => undefined)));
    }
  });
}
