import type { Page } from "@playwright/test";
import { atRest } from "./at-rest.ts";
import { expect, test } from "./fixtures.ts";
import { fakeSoftKeyboard, key, keysBar, showKeyboard } from "./phone-key-bar.ts";

// An iPhone 15 Pro (393 x 852 pt) with its 34 pt home inset, which Playwright reports as 0, so the token is set by hand.
test.use({ serviceWorkers: "block", hasTouch: true, isMobile: true, deviceScaleFactor: 3 });

const WIDTH = 393;
const HEIGHT = 852;
const HOME_INDICATOR = 34;

/** The blank page between the grid's last row and the keys panel's top, and one row's height. */
async function band(page: Page): Promise<{ readonly gap: number; readonly row: number }> {
  return page.evaluate(() => {
    const rows = document.querySelectorAll("[data-terminal] .term-row:not(.term-scrollback-row)");
    const last = rows[rows.length - 1]?.getBoundingClientRect();
    const panel = document.querySelector('[role="toolbar"][aria-label="Terminal keys"]')?.parentElement;
    const keys = panel?.getBoundingClientRect();
    if (last === undefined || keys === undefined) throw new Error("grid or keys panel not laid out");
    return { gap: Math.round(keys.top - last.bottom), row: Math.round(last.height) };
  });
}

// The owner's report (#3312): a terminal opened on the phone drew the size its attach was sent ahead at, not its box,
// so blank rows stood over the keys until the first input (the input card, the keyboard) fitted the grid again.
test("393 with the home inset: a fresh terminal's grid reaches the keys, docked and riding, with no input first", async ({
  page,
}) => {
  await fakeSoftKeyboard(page, { raiseOnFocus: false, innerHeightFollows: true, pan: 0 });
  await page.setViewportSize({ width: WIDTH, height: HEIGHT });
  await page.goto("/");
  await page.addStyleTag({ content: `:root { --safe-bottom: ${HOME_INDICATOR}px !important; }` });
  await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("banner").getByRole("button", { name: "New tab" }).click();
  await expect(page.locator("[data-terminal]")).toContainText("$", { timeout: 15_000 });
  await expect(keysBar(page)).toBeVisible();
  await atRest(page);
  const shot = process.env["KEYBAR_SHOT"];
  if (shot !== undefined) {
    // The capture marks the measured band: the blank page between the grid's last row and the keys, which draws no edge.
    await page.evaluate(() => {
      const rows = document.querySelectorAll("[data-terminal] .term-row:not(.term-scrollback-row)");
      const last = rows[rows.length - 1]?.getBoundingClientRect();
      const keys = document
        .querySelector('[role="toolbar"][aria-label="Terminal keys"]')
        ?.parentElement?.getBoundingClientRect();
      if (last === undefined || keys === undefined) return;
      const mark = document.createElement("div");
      mark.style.cssText = `position:fixed;left:0;right:0;top:${last.bottom}px;height:${Math.max(0, keys.top - last.bottom)}px;background:rgb(255 80 80 / 0.35);border-top:2px solid rgb(255 80 80);z-index:99;pointer-events:none`;
      document.body.append(mark);
    });
    await page.screenshot({ path: shot });
  }
  await expect
    .poll(
      async () => {
        const { gap, row } = await band(page);
        return gap < row;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
  await key(page, "Show keyboard").click();
  await showKeyboard(page, 336);
  await atRest(page);
  await expect
    .poll(
      async () => {
        const { gap, row } = await band(page);
        return gap < row;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
});
