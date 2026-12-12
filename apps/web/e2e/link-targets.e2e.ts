import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { commandModifier } from "./platform-keys.ts";
import { openSettingsSection } from "./settings-sections.ts";

test.use({ serviceWorkers: "block" });

const URL_TEXT = "https://example.com/link-target";

/** Every href the page asked to open in a new tab; window.open is stubbed so a test never leaves the page. */
const opened = (page: Page): Promise<string[]> =>
  page.evaluate(() => (Reflect.get(window, "__opened") as string[] | undefined) ?? []);

async function linkPoint(terminal: Locator): Promise<{ x: number; y: number }> {
  const row = terminal
    .locator(".term-row:not(.term-scrollback-row)")
    .filter({ hasText: /^see https/ })
    .last();
  await expect(row).toBeVisible({ timeout: 15_000 });
  const box = await row.boundingBox();
  const cell = await terminal.evaluate((element) =>
    parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width")),
  );
  if (box === null) throw new Error("the row has no box");
  return { x: box.x + 10.5 * cell, y: box.y + box.height / 2 };
}

async function clickLink(page: Page, terminal: Locator): Promise<void> {
  const at = await linkPoint(terminal);
  const mod = (await commandModifier(page)) === "super" ? "Meta" : "Control";
  await page.keyboard.down(mod);
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up(mod);
}

async function chooseWebTarget(page: Page, label: string): Promise<void> {
  await page.goto("/settings");
  await openSettingsSection(page, "Links");
  const segment = page.getByRole("group", { name: "Web links open in" }).getByRole("button", { name: label });
  await segment.click();
  await expect(segment).toHaveAttribute("aria-pressed", "true");
  await page.goto("/");
}

test("Settings, Links decides what Cmd/Ctrl+click on a web link does (#3091)", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.defineProperty(window, "__opened", { value: seen });
    window.open = (url?: string | URL) => {
      seen.push(String(url));
      return null;
    };
  });
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`echo 'see ${URL_TEXT} now'`);
  await page.keyboard.press("Enter");

  // The default keeps today's behaviour: the link opens at once.
  await clickLink(page, terminal);
  await expect.poll(() => opened(page)).toEqual([URL_TEXT]);

  await chooseWebTarget(page, "Ask");
  const asked = page.locator("[data-terminal]").last();
  await clickLink(page, asked);
  const menu = page.getByRole("menu", { name: "Link" });
  await expect(menu).toContainText(URL_TEXT);
  expect(await opened(page)).toEqual([]);
  await page.keyboard.press("Escape");

  await chooseWebTarget(page, "Copy link");
  await clickLink(page, page.locator("[data-terminal]").last());
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(URL_TEXT);
  expect(await opened(page)).toEqual([]);
  await expect(menu).toHaveCount(0);
});
