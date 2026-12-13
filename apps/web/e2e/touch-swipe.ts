import type { CDPSession, Page } from "@playwright/test";

/**
 * A one-finger swipe from (x0, y) to (x1, y1) in `steps` moves over `ms` milliseconds of event time: the touches carry
 * their own timestamps, so the release speed the page measures is the one asked for, however fast the runner is.
 */
export async function swipe(
  page: Page,
  x0: number,
  x1: number,
  ms: number,
  steps = 12,
  y = 420,
  y1 = y,
): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await swipeWith(cdp, x0, x1, ms, steps, y, y1);
  await cdp.detach();
}

/**
 * `swipe` through a DevTools session the caller holds. Closing any session sets the page's animation clock running at
 * its normal rate again (#3807), so a spec that holds the clock (Animation.setPlaybackRate) swipes through that session.
 */
export async function swipeWith(
  cdp: CDPSession,
  x0: number,
  x1: number,
  ms: number,
  steps = 12,
  y = 420,
  y1 = y,
): Promise<void> {
  const t0 = Date.now() / 1000;
  const at = (i: number): number => t0 + (ms / 1000) * (i / steps);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x0, y }], timestamp: at(0) });
  for (let i = 1; i <= steps; i++) {
    const [x, yi] = [x0 + ((x1 - x0) * i) / steps, y + ((y1 - y) * i) / steps];
    // oxlint-disable-next-line no-await-in-loop -- each move has to reach the page after the one before it
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: yi }], timestamp: at(i) });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: at(steps) });
}
