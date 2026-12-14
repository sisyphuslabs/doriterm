// A tab's status glyph sits in its Close's kept place, and Close takes the place where it shows (HIG, Pointing devices:
// a tabbed window's close button). On a touchscreen laptop the mouse hovers and a finger taps: under the mouse the glyph
// gives way to Close over the tab; under a finger the selected tab shows Close until the mouse comes back, and the other
// tabs keep their glyph.
import type { Locator, Page } from "@playwright/test";
import { agentRow, endAgent, startAgent } from "./agents.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { TOUCHSCREEN_LAPTOP } from "./pointer-feel.ts";
import { tabOf } from "./tab-strip.ts";

test.use({
  serviceWorkers: "block",
  viewport: { width: 1440, height: 900 },
  launchOptions: [
    async ({ browserName }, use) => use(browserName === "chromium" ? { args: TOUCHSCREEN_LAPTOP } : {}),
    { scope: "worker" },
  ],
});

const itemOf = (tab: Locator) => tab.locator("xpath=..");
const glyphOf = (tab: Locator) => tab.getByRole("img", { name: "Working", exact: true });
const closeOf = (tab: Locator) => itemOf(tab).locator("[data-tab-close]");

const centre = async (locator: Locator): Promise<{ x: number; y: number }> => {
  const box = await locator.boundingBox();
  if (box === null) throw new Error("no box");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

async function fingerTap(page: Page, target: Locator): Promise<void> {
  const point = await centre(target);
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await session.detach();
}

test("a tab's status sits where its Close shows, and gives way to Close under the mouse or a finger", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "blink settings emulate the pointer media, CDP sends the finger");
  const address = startAgent("host", "slot-agent", "working");
  try {
    await page.goto("/");
    await agentRow(page, "slot-agent", false).click({ timeout: 20_000 });
    const tab = await tabOf(page, address);
    await expect(tab).toHaveAttribute("aria-selected", "true", { timeout: 15_000 });
    await openNewTerminal(page);
    await expect(tab).toHaveAttribute("aria-selected", "false");

    // At rest the glyph is drawn, in Close's place, and Close is not.
    await page.mouse.move(700, 600);
    await expect(glyphOf(tab)).toHaveCSS("opacity", "1");
    await expect(closeOf(tab)).toHaveCSS("opacity", "0");
    const [glyph, close] = [await centre(glyphOf(tab)), await centre(closeOf(tab))];
    expect(Math.abs(glyph.x - close.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(glyph.y - close.y)).toBeLessThanOrEqual(1);
    const width = (await itemOf(tab).boundingBox())?.width;

    // The mouse over the tab: Close in the same place, and the tab keeps its width.
    await tab.hover();
    await expect(closeOf(tab)).toHaveCSS("opacity", "1");
    await expect(glyphOf(tab)).toHaveCSS("opacity", "0");
    expect((await itemOf(tab).boundingBox())?.width).toBe(width);

    // A finger selects the tab: as the selected tab under a finger it shows Close in place of its glyph.
    await page.mouse.move(700, 600);
    await fingerTap(page, tab.locator("span.truncate"));
    await expect(tab).toHaveAttribute("aria-selected", "true");
    expect(await page.evaluate(() => document.documentElement.dataset["pointer"])).toBe("touch");
    await expect(closeOf(tab)).toHaveCSS("opacity", "1");
    await expect(glyphOf(tab)).toHaveCSS("opacity", "0");

    // Another tab selected by a finger: this one shows its glyph again, and its Close is hidden.
    const other = page.getByRole("tablist", { name: "Tabs" }).getByRole("tab").last();
    await fingerTap(page, other);
    await expect(other).toHaveAttribute("aria-selected", "true");
    await expect(glyphOf(tab)).toHaveCSS("opacity", "1");
    await expect(closeOf(tab)).toHaveCSS("opacity", "0");
  } finally {
    endAgent("host", address);
  }
});
