// A file opened in Doriterm closes like a terminal pane does: its pane header's Close pane, or the pane.close key inside it.
// A user said a file opened in Doriterm had no way to close it.
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { pressShortcut } from "./platform-keys.ts";

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

async function openNotes(page: Page): Promise<void> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "viewer-close-")));
  writeFileSync(join(dir, "notes.txt"), "close me when done\n");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`cd '${dir}'`);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Show inspector" }).click();
  const tree = page.getByRole("tree", { name: `Files in ${basename(dir)}` });
  await expect(tree).toBeVisible({ timeout: 15_000 });
  await tree.getByRole("treeitem", { name: "notes.txt" }).click();
  await expect(viewer(page)).toContainText("close me when done", { timeout: 15_000 });
}

const viewer = (page: Page) => page.getByRole("region", { name: "notes.txt viewer" });
const frame = (page: Page) => page.locator('section[data-pane-kind="viewer"]');

test("a file's viewer closes from its header's Close pane, and the terminal stays", async ({ page }) => {
  await page.goto("/");
  await openNotes(page);
  await frame(page).getByRole("button", { name: "Close pane", exact: true }).click();
  await expect(viewer(page)).toHaveCount(0);
  await expect(page.locator('[data-focused="true"] [data-terminal]')).toBeVisible();
});

test("the pane.close key closes the focused viewer, not the terminal beside it", async ({ page }) => {
  await page.goto("/");
  await openNotes(page);
  const terminals = await page.locator("[data-terminal]").count();
  await viewer(page).getByText("close me when done").click();
  await pressShortcut(page, "pane.close");
  await expect(viewer(page)).toHaveCount(0);
  await expect(page.locator("[data-terminal]")).toHaveCount(terminals);
});
