import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { pressShortcut } from "./platform-keys.ts";

// Select all and an Alt+drag's block are selections as any other: their cells look as an ordinary drag over the same
// cells leaves them, text included, whichever way the terminal is drawn (#5127).
endOwnTerminals();
test.use({ serviceWorkers: "block" });

const LINE = "plain 한글 0123";
/** The line's columns: each of the two syllables is two cells. */
const COLUMNS = 15;

/** The box of columns `from` up to `to` of the row that holds the line. */
async function cells(terminal: Locator, from: number, to: number) {
  const row = terminal
    .locator(".term-row")
    .filter({ hasText: new RegExp(`^${LINE}`) })
    .first();
  const box = await row.boundingBox();
  if (box === null) throw new Error("the line is not on the screen");
  const cell = await row.evaluate((element) =>
    Number.parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width")),
  );
  return { x: box.x + from * cell, y: box.y, width: (to - from) * cell, height: box.height };
}

async function drag(page: Page, over: { x: number; y: number; width: number; height: number }): Promise<void> {
  const y = over.y + over.height / 2;
  await page.mouse.move(over.x + 1, y);
  await page.mouse.down();
  await page.mouse.move(over.x + over.width - 1, y, { steps: 6 });
  await page.mouse.up();
}

/** The pixels of `box` once the frame that follows is drawn, without the edge the pane's round corner cuts. */
async function drawn(page: Page, box: { x: number; y: number; width: number; height: number }): Promise<string> {
  const clip = { x: box.x + 2, y: box.y + 2, width: box.width - 2, height: box.height - 2 };
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return (await page.screenshot({ clip, animations: "disabled" })).toString("base64");
}

for (const renderer of ["dom", "webgl"] as const) {
  test(`${renderer}: Select all and an Alt+drag are drawn as an ordinary drag over the same cells`, async ({
    page,
  }) => {
    // The page draws with WebGL on a GPU only, which it knows by the renderer's name (renderer-choice.ts).
    await page.addInitScript(
      (name) => {
        const { getParameter } = WebGL2RenderingContext.prototype;
        WebGL2RenderingContext.prototype.getParameter = function (this: WebGL2RenderingContext, parameter: number) {
          const asked = this.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL;
          return parameter === asked ? name : getParameter.call(this, parameter);
        };
      },
      renderer === "webgl" ? "a GPU" : "SwiftShader",
    );
    await page.goto("/");
    const terminal = await openNewTerminal(page);
    await terminal.getByRole("textbox").focus();
    await page.keyboard.type(`clear; printf '%s\\n' '${LINE}'`);
    await page.keyboard.press("Enter");
    await expect(terminal).toContainText(LINE, { timeout: 15_000 });
    await expect(terminal.locator("canvas.term-gpu-canvas:not([hidden])")).toHaveCount(renderer === "webgl" ? 1 : 0);
    const line = await cells(terminal, 0, COLUMNS);
    // From the third letter to the end of the second syllable.
    const block = await cells(terminal, 2, 10);
    const elsewhere = [line.x + line.width + 200, line.y + 200] as const;

    for (const colorScheme of ["dark", "light"] as const) {
      // oxlint-disable-next-line no-await-in-loop -- one page, shown in one theme after the other
      await test.step(colorScheme, async () => {
        await page.emulateMedia({ colorScheme });
        await drag(page, line);
        const dragged = await drawn(page, line);
        await page.mouse.click(...elsewhere);
        const plain = await drawn(page, line);
        await drag(page, block);
        const blockDragged = await drawn(page, line);
        await page.mouse.click(...elsewhere);
        expect(new Set([plain, dragged, blockDragged]).size).toBe(3);

        await pressShortcut(page, "terminal.select_all");
        await expect.poll(() => drawn(page, line)).toBe(dragged);
        await page.mouse.click(...elsewhere);
        await expect.poll(() => drawn(page, line)).toBe(plain);

        await page.keyboard.down("Alt");
        await drag(page, block);
        await page.keyboard.up("Alt");
        await expect.poll(() => drawn(page, line)).toBe(blockDragged);
        await page.mouse.click(...elsewhere);
        await expect.poll(() => drawn(page, line)).toBe(plain);
      });
    }
  });
}
