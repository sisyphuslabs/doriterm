import type { Page } from "@playwright/test";
import { atRest } from "./at-rest.ts";
import { expect, test } from "./fixtures.ts";
import { inserted } from "./motion-watch.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { openPhoneTerminal, PHONE } from "./phone-key-bar.ts";

// Back by swiping from a pushed phone screen's leading edge (#3032): the screen follows the finger, a release past half
// way or a flick goes back, anything else springs back.

test.use({ serviceWorkers: "block", ...PHONE });

endOwnTerminals();

/**
 * A one-finger swipe from (x0, y) to (x1, y) in `steps` moves over `ms` milliseconds of event time: the touches carry
 * their own timestamps, so the release speed the page measures is the one asked for, however fast the runner is.
 */
async function swipe(page: Page, x0: number, x1: number, ms: number, steps = 12, y = 420): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const t0 = Date.now() / 1000;
  const at = (i: number): number => t0 + (ms / 1000) * (i / steps);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x0, y }], timestamp: at(0) });
  for (let i = 1; i <= steps; i++) {
    const x = x0 + ((x1 - x0) * i) / steps;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }], timestamp: at(i) });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: at(steps) });
  await cdp.detach();
}

const agents = (page: Page) => page.getByRole("heading", { name: "Agents" });

test("a slow swipe from the edge past half the screen goes back, the screen leaving from where the finger let go", async ({
  page,
}) => {
  const terminal = await openPhoneTerminal(page);
  const leaving = await inserted(page, "[data-leaving]:not([style*='z-index: 0'])");
  await swipe(page, 4, 260, 900);
  const picture = await leaving();
  expect(picture.motions.map((motion) => motion.what)).toEqual(["transform"]);
  await expect(agents(page)).toBeVisible();
  await expect(terminal).toHaveCount(0);
  await expect(page.locator("[data-leaving]")).toHaveCount(0);
});

test("a short slow swipe springs back and leaves the terminal where it was", async ({ page }) => {
  const terminal = await openPhoneTerminal(page);
  await swipe(page, 4, 120, 900);
  await atRest(page);
  await expect(terminal).toBeVisible();
  await expect(agents(page)).toHaveCount(0);
  const transform = await page.locator(".motion-push").evaluate((screen) => getComputedStyle(screen).transform);
  expect(transform).toBe("none");
  await expect(page.locator("[data-leaving]")).toHaveCount(0);
});

test("a short flick goes back at the finger's speed", async ({ page }) => {
  await openPhoneTerminal(page);
  await swipe(page, 4, 90, 60, 6);
  await expect(agents(page)).toBeVisible();
});

test("a swipe that does not start at the edge is the terminal's, not Back", async ({ page }) => {
  const terminal = await openPhoneTerminal(page);
  await swipe(page, 120, 380, 300);
  await atRest(page);
  await expect(terminal).toBeVisible();
  await expect(agents(page)).toHaveCount(0);
});

test("Settings on a phone goes back by the same swipe", async ({ page }) => {
  await page.goto("/");
  await expect(agents(page)).toBeVisible({ timeout: 20_000 });
  await page.getByRole("link", { name: "Settings" }).first().click();
  await expect(page.locator("[data-settings-sheet]")).toBeVisible();
  await atRest(page);
  await swipe(page, 4, 300, 600);
  await expect(page.locator("[data-settings-sheet]")).toHaveCount(0);
  await expect(agents(page)).toBeVisible();
});

test.describe("under reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("the swipe still goes back, without a picture sliding off", async ({ page }) => {
    await openPhoneTerminal(page);
    await page.evaluate(() => {
      new MutationObserver((records) => {
        for (const record of records)
          for (const node of record.addedNodes)
            if (node instanceof HTMLElement && node.hasAttribute("data-leaving") && node.style.zIndex === "40")
              Reflect.set(window, "__slid", true);
      }).observe(document.body, { childList: true });
    });
    await swipe(page, 4, 260, 900);
    await expect(agents(page)).toBeVisible();
    expect(await page.evaluate(() => Reflect.get(window, "__slid") === true)).toBe(false);
  });
});
