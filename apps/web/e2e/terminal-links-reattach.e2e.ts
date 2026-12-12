import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { commandModifier } from "./platform-keys.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

/** Forty numbered pieces, so the URL wraps over several rows and each row has a piece no other row holds. */
const URL_TEXT = `https://example.com/${Array.from({ length: 40 }, (_, index) => `p${String(index).padStart(2, "0")}`).join("-")}`;

/** The page position of a column on the grid row whose text matches `text`. */
async function cellPoint(terminal: Locator, text: RegExp, col: number): Promise<{ x: number; y: number }> {
  const row = terminal.locator(".term-row").filter({ hasText: text }).last();
  await expect(row).toBeVisible({ timeout: 15_000 });
  const box = await row.boundingBox();
  const cell = await terminal.evaluate((element) =>
    parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width")),
  );
  if (box === null) throw new Error("the row has no box");
  return { x: box.x + (col + 0.5) * cell, y: box.y + box.height / 2 };
}

const opened = (page: Page): Promise<string[]> =>
  page.evaluate(() => (Reflect.get(window, "__opened") as string[] | undefined) ?? []);

test("a URL the terminal wrapped before a reattach still opens whole from any of its rows (#3009)", async ({
  page,
}) => {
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
  await page.keyboard.type(`printf '%s\\n' '${URL_TEXT}'`);
  await page.keyboard.press("Enter");
  await expect(terminal.locator(".term-row").filter({ hasText: /p39\s*$/ })).toHaveCount(1, { timeout: 15_000 });

  // A reload attaches again, and the core repaints the terminal: the URL's rows must still be one wrapped line.
  await page.reload();
  const again = page.locator("[data-terminal]").last();
  const last = again.locator(".term-row").filter({ hasText: /p39\s*$/ });
  await expect(last).toHaveCount(1, { timeout: 30_000 });
  const modifier = (await commandModifier(page)) === "super" ? "Meta" : "Control";
  // The row ending the URL, away from its start: only a link that follows the wrap back finds the whole URL there.
  const point = await cellPoint(again, /p39\s*$/, 1);
  await page.keyboard.down(modifier);
  await page.mouse.click(point.x, point.y);
  await page.keyboard.up(modifier);
  await expect.poll(() => opened(page)).toEqual([URL_TEXT]);
});
