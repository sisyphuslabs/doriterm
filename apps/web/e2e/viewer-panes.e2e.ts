import type { Locator, Page } from "@playwright/test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { commandModifier } from "./platform-keys.ts";

test.use({ serviceWorkers: "block" });

// A 1x1 PNG, so the image viewer has a real image to decode.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

async function ctrlClickRow(page: Page, terminal: Locator, text: RegExp, col: number): Promise<void> {
  const row = terminal.locator(".term-row:not(.term-scrollback-row)").filter({ hasText: text }).last();
  await expect(row).toBeVisible({ timeout: 15_000 });
  const box = await row.boundingBox();
  const cell = await terminal.evaluate((element) =>
    parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width")),
  );
  if (box === null) throw new Error("the row has no box");
  const mod = (await commandModifier(page)) === "super" ? "Meta" : "Control";
  await page.keyboard.down(mod);
  await page.mouse.click(box.x + (col + 0.5) * cell, box.y + box.height / 2);
  await page.keyboard.up(mod);
}

test("Cmd/Ctrl+click on a printed file path opens it in a text viewer pane (#3091)", async ({
  page,
}, info) => {
  // The e2e core runs on this machine, so a file written here is the terminal's machine's file.
  const dir = mkdtempSync(join(tmpdir(), "viewer-e2e-"));
  writeFileSync(join(dir, "notes.md"), "# Notes\nhello from the viewer\n");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`echo 'F ${dir}/notes.md'`);
  await page.keyboard.press("Enter");

  await ctrlClickRow(page, terminal, /^F \//, 4);
  const text = page.getByRole("region", { name: "notes.md viewer" });
  await expect(text.locator('[data-slot="viewer-text"]')).toContainText("hello from the viewer", { timeout: 15_000 });
  await page.screenshot({ path: info.outputPath("viewer-text-1440.png") });

});

test("an image path opens the image viewer with the decoded image (#3091)", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "viewer-e2e-"));
  writeFileSync(join(dir, "dot.png"), PNG);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`echo 'G ${dir}/dot.png'`);
  await page.keyboard.press("Enter");
  await ctrlClickRow(page, terminal, /^G \//, 4);
  const image = page.getByRole("region", { name: "dot.png viewer" }).getByRole("img", { name: "dot.png" });
  await expect(image).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(1);
});

test("a viewer of a file that is gone says so and offers Retry (#3091)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type("echo 'H /nonexistent/doriterm-viewer.txt'");
  await page.keyboard.press("Enter");
  await ctrlClickRow(page, terminal, /^H \//, 4);
  const viewer = page.getByRole("region", { name: "doriterm-viewer.txt viewer" });
  await expect(viewer).toContainText("no such file or folder", { timeout: 15_000 });
  await expect(viewer.getByRole("button", { name: "Retry" })).toBeVisible();
});
