import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { type Cells, drawWithWebgl, inkOf } from "./preedit-ink.ts";

// A wide glyph's second cell carries no glyph of its own. When a wide glyph is written over cells that held narrow
// glyphs (a shell redrawing a wrapped line, a program rewriting a row), the WebGL grid kept the old glyph in that cell,
// and since glyph quads reach a cell past their own (#3405) it drew that old glyph over the new one (#3423).
test.use({ serviceWorkers: "block" });

async function rowCells(terminal: Locator, marker: string): Promise<Cells> {
  const row = terminal.locator(".term-row:not(.term-scrollback-row)").filter({ hasText: new RegExp(`^${marker}\\|`) });
  await expect(row).toHaveCount(1, { timeout: 15_000 });
  const cell = await terminal.evaluate((element) =>
    Number.parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width")),
  );
  const box = await row.boundingBox();
  if (box === null) throw new Error("the row is not laid out");
  return { x: box.x + 2 * cell, y: box.y, width: 8 * cell, height: box.height };
}

async function print(page: Page, terminal: Locator): Promise<void> {
  await terminal.getByRole("textbox").focus();
  // Row A: eight narrow glyphs, then the same cells rewritten with four wide ones. Row B: the four wide ones alone.
  await page.keyboard.type(
    `clear; printf 'A|bdfhbdfh\\rA|\\352\\267\\270\\352\\267\\270\\352\\267\\270\\352\\267\\270|\\nB|\\352\\267\\270\\352\\267\\270\\352\\267\\270\\352\\267\\270|\\n'\r`,
  );
}

for (const renderer of ["dom", "webgl"] as const) {
  test(`${renderer}: wide glyphs written over narrow ones draw as they do on a fresh row`, async ({ page }) => {
    if (renderer === "webgl") await drawWithWebgl(page);
    await page.goto("/");
    const terminal = await openNewTerminal(page);
    if (renderer === "webgl") await expect(terminal.locator("canvas.term-gpu-canvas:not([hidden])")).toHaveCount(1);
    await print(page, terminal);
    const rewritten = await rowCells(terminal, "A");
    const fresh = await rowCells(terminal, "B");
    await expect
      .poll(
        async () => {
          const a = await inkOf(page, rewritten);
          const b = await inkOf(page, fresh);
          return Math.abs(a.mass / b.mass - 1);
        },
        { timeout: 10_000 },
      )
      .toBeLessThan(0.02);
  });
}
