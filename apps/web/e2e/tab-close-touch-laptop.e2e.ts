// A touchscreen laptop (#3812 review): its primary pointer is fine, so `coarse:` never applies, yet a finger taps it. An
// inactive tab's Close is hidden there, so a finger on its kept place selects the tab and closes nothing, whether or not
// the last pointer was already a finger; the selected tab's Close shows while the last pointer is a finger.
import type { Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { TOUCHSCREEN_LAPTOP } from "./pointer-feel.ts";

test.use({
  serviceWorkers: "block",
  viewport: { width: 1440, height: 900 },
  launchOptions: [
    async ({ browserName }, use) => use(browserName === "chromium" ? { args: TOUCHSCREEN_LAPTOP } : {}),
    { scope: "worker" },
  ],
});

const tabBar = (page: Page) => page.getByRole("tablist", { name: "Tabs" }).getByRole("tab");
const closeOf = (page: Page, index: number) => page.locator("[data-tab-id]").nth(index).locator("[data-tab-close]");

async function fingerTapOn(page: Page, index: number): Promise<void> {
  const box = await closeOf(page, index).boundingBox();
  if (box === null) throw new Error(`tab ${index} has no Close box`);
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await session.detach();
}

test("a finger on an inactive tab's hidden Close selects the tab and closes nothing", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "blink settings emulate the pointer media, CDP sends the finger");
  expect(await page.evaluate(() => matchMedia("(pointer: fine)").matches)).toBe(true);
  await page.goto("/");
  for (let i = 0; i < 2; i++) {
    // oxlint-disable-next-line no-await-in-loop -- one tab after another
    await openNewTerminal(page);
  }
  await tabBar(page).nth(0).click();
  await expect(tabBar(page).nth(0)).toHaveAttribute("aria-selected", "true");

  // The first finger after the mouse: the root still says mouse when the tap lands.
  await fingerTapOn(page, 1);
  await expect(tabBar(page).nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(tabBar(page)).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.dataset["pointer"])).toBe("touch");
  await expect(closeOf(page, 1)).toHaveCSS("opacity", "1");
  await expect(closeOf(page, 0)).toHaveCSS("opacity", "0");

  // A finger again, the root already saying touch.
  await fingerTapOn(page, 0);
  await expect(tabBar(page).nth(0)).toHaveAttribute("aria-selected", "true");
  await expect(tabBar(page)).toHaveCount(2);
});
