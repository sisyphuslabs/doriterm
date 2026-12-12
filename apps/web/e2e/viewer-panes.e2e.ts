import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { commandModifier } from "./platform-keys.ts";
import { ctrlClickRow, specPdf } from "./viewer-files.ts";

test.use({ serviceWorkers: "block" });

/** A pane's card frame as the browser paints it: border width and colour, corner radius, background. */
const frame = (element: Element): string[] => {
  const style = getComputedStyle(element);
  return [style.borderTopWidth, style.borderTopColor, style.borderTopLeftRadius, style.backgroundColor];
};

// A 1x1 PNG, so the image viewer has a real image to decode.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

test("Cmd/Ctrl+click on a printed file path opens it in a text viewer pane (#3091)", async ({ page }, info) => {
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
  await expect(text.locator('[data-slot="viewer-markdown"]')).toContainText("hello from the viewer", {
    timeout: 15_000,
  });
  await expect(text.locator('[data-slot="viewer-meta"]')).toHaveText("30 B");
  await expect(text.locator('[data-slot="viewer-crumbs"]')).toHaveCount(0);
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

test("the image viewer shows Fit and the zoom, and Cmd/Ctrl+= zooms in (screen 5)", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "viewer-e2e-"));
  writeFileSync(join(dir, "dot.png"), PNG);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`echo 'Z ${dir}/dot.png'`);
  await page.keyboard.press("Enter");
  await ctrlClickRow(page, terminal, /^Z \//, 4);
  const viewer = page.getByRole("region", { name: "dot.png viewer" });
  await expect(viewer.getByRole("button", { name: "Fit" })).toHaveAttribute("aria-pressed", "true", {
    timeout: 15_000,
  });
  await expect(viewer.locator('[data-slot="viewer-meta"]')).toHaveText("1 × 1 · 68 B");
  await viewer.locator('[data-slot="viewer-image"]').focus();
  const mod = (await commandModifier(page)) === "super" ? "Meta" : "Control";
  await page.keyboard.press(`${mod}+=`);
  await expect(viewer.getByRole("button", { name: /^Zoom 125%/ })).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Fit" })).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press(`${mod}+=`);
  await page.keyboard.press(`${mod}+=`);
  await expect(viewer.getByRole("button", { name: /^Zoom 200%/ })).toBeVisible();
});

test("a PDF shows its page count and pages with PageDown (screen 5)", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "viewer-e2e-"));
  writeFileSync(join(dir, "spec.pdf"), specPdf(2));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`echo 'P ${dir}/spec.pdf'`);
  await page.keyboard.press("Enter");
  await ctrlClickRow(page, terminal, /^P \//, 4);
  const viewer = page.getByRole("region", { name: "spec.pdf viewer" });
  const meta = viewer.locator('[data-slot="viewer-meta"]');
  await expect(meta).toHaveText("Page 1 of 2", { timeout: 15_000 });
  // A viewer pane is framed as a card, exactly as the terminal pane beside it (#3195, mockups 01 and 05).
  const viewerFrame = await viewer.locator("xpath=ancestor::section[@data-pane-kind]").evaluate(frame);
  expect(viewerFrame[0]).not.toBe("0px");
  expect(viewerFrame).toEqual(await terminal.locator("xpath=ancestor::section[@data-split]").evaluate(frame));
  await expect(viewer.locator('[data-page="1"]')).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
  const pages = viewer.locator('[data-slot="viewer-pdf"]');
  await pages.evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
  await expect(meta).toHaveText("Page 2 of 2");
  await pages.focus();
  await page.keyboard.press("Home");
  await expect(meta).toHaveText("Page 1 of 2");
  await page.keyboard.press("PageDown");
  await expect(meta).toHaveText("Page 2 of 2");
  await viewer.getByRole("button", { name: "Find in PDF" }).click();
  await expect(viewer.getByRole("searchbox")).toBeFocused();
  await page.keyboard.type("Release spec");
  await expect(viewer.locator("[data-find-result]")).toHaveText("1 of 1", { timeout: 15_000 });
  await expect(viewer.locator('[data-slot="pdf-find-current"]')).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(viewer.locator("[data-find-result]")).toHaveText("1 of 1");
});
