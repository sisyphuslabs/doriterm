import type { Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, openNewTerminal, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

/** A folder with two files, as a terminal's space shows it in Files. */
function folder(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "open-entry-e2e-")));
  writeFileSync(join(dir, "a-first.md"), "# site\n");
  writeFileSync(join(dir, "b-second.md"), "open me\n");
  execFileSync("git", ["init", "-q"], { cwd: dir });
  return dir;
}

async function terminalIn(page: Page, dir: string): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`cd '${dir}'`);
  await page.keyboard.press("Enter");
}

const plus = (page: Page) => page.getByRole("button", { name: "New tab" }).first();

test("+ opens Terminal and File, in that order; a browser tab has no Browser (#3201)", async ({ page }) => {
  await page.goto("/");
  await openNewTerminal(page);
  await plus(page).click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText([/^Terminal/, "File"]);
  // The agents hc can start sit under Terminal, so none of them became unreachable.
  await menu.getByRole("menuitem", { name: /^Terminal/ }).hover();
  await expect(page.getByRole("menu").getByText("Start an agent")).toBeVisible();
  await page.keyboard.press("Escape");
});

test("the palette offers New tab and Open file, and no Open browser in a browser tab (#3201)", async ({ page }) => {
  await page.goto("/");
  await openNewTerminal(page);
  await page.getByRole("button", { name: "Command palette" }).first().click();
  const combobox = page.getByRole("combobox", { name: "Command" });
  await combobox.fill("open");
  await expect(page.getByRole("option", { name: /^Open file/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /^Open browser/ })).toHaveCount(0);
  await combobox.fill("new tab");
  await expect(page.getByRole("option", { name: /^New tab/ })).toBeVisible();
});

test("File shows Files with the keyboard in the tree; Enter opens the file beside the terminal (#3201)", async ({
  page,
}) => {
  const dir = folder();
  await terminalIn(page, dir);
  await plus(page).click();
  await page.getByRole("menu").getByRole("menuitem", { name: "File" }).click();
  const tree = page.getByRole("tree", { name: `Files in ${basename(dir)}` });
  await expect(tree).toBeVisible({ timeout: 15_000 });
  await expect(tree.getByRole("treeitem", { name: /^a-first\.md/ })).toBeFocused({ timeout: 15_000 });
  await page.keyboard.press("ArrowDown");
  await expect(tree.getByRole("treeitem", { name: /^b-second\.md/ })).toBeFocused();
  await page.keyboard.press("Enter");
  const viewer = page.getByRole("region", { name: "b-second.md viewer" });
  await expect(viewer.locator('[data-slot="viewer-text"]')).toContainText("open me", { timeout: 15_000 });
  const terminalBox = await page.locator("[data-terminal]").first().boundingBox();
  const viewerBox = await viewer.boundingBox();
  expect(terminalBox !== null && viewerBox !== null && viewerBox.x > terminalBox.x + terminalBox.width - 1).toBe(true);
});

test("Open file from the palette does the same as the menu's File (#3201)", async ({ page }) => {
  const dir = folder();
  await terminalIn(page, dir);
  await page.getByRole("button", { name: "Command palette" }).first().click();
  await page.getByRole("combobox", { name: "Command" }).fill("Open file");
  await page.getByRole("option", { name: /^Open file/ }).click();
  const tree = page.getByRole("tree", { name: `Files in ${basename(dir)}` });
  await expect(tree.getByRole("treeitem", { name: /^a-first\.md/ })).toBeFocused({ timeout: 15_000 });
});
