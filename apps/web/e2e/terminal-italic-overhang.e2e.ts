import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { type Cells, drawWithWebgl, inkOf } from "./preedit-ink.ts";

// An italic glyph leans past its advance: JetBrains Mono's italic T reaches about 0.3 of a cell into the next one. The
// DOM lets that ink overhang its span; the WebGL atlas cut every glyph at its own cell's edge, so the top of each
// italic stem was sliced off (d read as a, md as ma: #3405).
test.use({ serviceWorkers: "block" });

const T_COLUMN = 4;

async function printItalicT(page: Page, terminal: Locator): Promise<Locator> {
  await page.evaluate(() => document.fonts.load(`italic 16px "JetBrains Mono Variable"`));
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`clear; printf '\\033[3m    T    \\033[0m|\\n'\r`);
  const row = terminal.locator(".term-row:not(.term-scrollback-row)").filter({ hasText: /^\s*T\s*\|/ });
  await expect(row).toHaveCount(1, { timeout: 15_000 });
  return row;
}

async function cellsAndInk(terminal: Locator, row: Locator) {
  const cell = await terminal.evaluate((element) =>
    Number.parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width")),
  );
  const box = await row.boundingBox();
  if (box === null) throw new Error("the row is not laid out");
  const cells: Cells = { x: box.x + (T_COLUMN - 1) * cell, y: box.y, width: 3 * cell, height: box.height };
  const reach = await row.evaluate((element) => {
    const style = getComputedStyle(element);
    const context = document.createElement("canvas").getContext("2d");
    if (context === null) throw new Error("no canvas to measure with");
    context.font = `italic ${style.fontSize} ${style.fontFamily}`;
    return { right: context.measureText("T").actualBoundingBoxRight };
  });
  return { cell, cells, reach };
}

for (const deviceScaleFactor of [1, 2]) {
  test.describe(`at ${deviceScaleFactor}x`, () => {
    test.use({ deviceScaleFactor });

    for (const renderer of ["dom", "webgl"] as const) {
      test(`${renderer}: an italic glyph's slant overhangs its cell instead of being cut at the edge`, async ({
        page,
      }) => {
        if (renderer === "webgl") await drawWithWebgl(page);
        await page.goto("/");
        const terminal = await openNewTerminal(page);
        const row = await printItalicT(page, terminal);
        if (renderer === "webgl") await expect(terminal.locator("canvas.term-gpu-canvas:not([hidden])")).toHaveCount(1);
        const { cell, cells, reach } = await cellsAndInk(terminal, row);
        // The font's own overhang past the T's cell, as the canvas measures it; the test means nothing without one.
        expect(reach.right - cell).toBeGreaterThan(1.5);
        // From the left cell's edge: the T's cell starts one cell in, and its ink reaches reach.right past that.
        // The pixels on either side of an edge are partly covered, so a pixel of rounding is allowed.
        await expect
          .poll(async () => Math.abs((await inkOf(page, cells)).right - (cell + reach.right)), { timeout: 10_000 })
          .toBeLessThan(1.5);
      });
    }
  });
}
