// a touchscreen laptop (#3459 P1): hover follows the pointer that can hover and the last pointer's kind, press follows the event.
import { expect, test } from "./fixtures.ts";
import { TOUCHSCREEN_LAPTOP, expectFeelByInput } from "./pointer-feel.ts";

test.use({
  serviceWorkers: "block",
  launchOptions: [
    async ({ browserName }, use) => use(browserName === "chromium" ? { args: TOUCHSCREEN_LAPTOP } : {}),
    { scope: "worker" },
  ],
});

test("a touchscreen laptop: a trackpad hovers, a finger presses and never hovers", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "blink settings emulate the pointer media, CDP sends the finger");
  expect(await page.evaluate(() => matchMedia("(any-hover: hover)").matches)).toBe(true);
  await expectFeelByInput(page);
});
