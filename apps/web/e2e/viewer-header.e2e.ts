import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, openNewTerminal, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block", permissions: ["clipboard-read", "clipboard-write"] });

test("a changed file opened from Files has its path from the space, a Modified chip, Read-only and line numbers (mockup 01)", async ({
  page,
}, info) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "viewer-header-")));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.email=e2e@test", "-c", "user.name=e2e", ...args], { cwd: dir });
  git("init", "-q");
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "deploy.ts"), "export const target = 'staging';\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  const body = Array.from({ length: 120 }, (_, at) => `export const step${at} = ${at};`).join("\n");
  writeFileSync(join(dir, "src", "deploy.ts"), body);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem("doriface.appearance", JSON.stringify({ mode: "system" })));
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`cd '${dir}'`);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Show inspector" }).click();
  const tree = page.getByRole("tree", { name: `Files in ${basename(dir)}` });
  await expect(tree).toBeVisible({ timeout: 15_000 });
  await tree.getByRole("treeitem", { name: "src" }).click();
  await tree.getByRole("treeitem", { name: "deploy.ts, modified" }).click();

  const viewer = page.getByRole("region", { name: "deploy.ts viewer" });
  const header = viewer.locator('[data-slot="viewer-header"]');
  await expect(viewer.locator('[data-slot="viewer-text"]')).toContainText("step0", { timeout: 15_000 });
  await expect(header.locator('[data-slot="viewer-crumbs"]')).toHaveText("src /");
  await expect(header.locator('[data-slot="badge"]')).toHaveText("Modified");
  await expect(header.locator('[data-slot="viewer-meta"]')).toHaveText("Read-only");
  await expect(header).not.toContainText(dir);
  await expect(viewer.locator('[data-column-number="1"]')).toBeVisible();
  await page.addStyleTag({ content: "*{caret-color:transparent!important}" });
  const shoot = async (scheme: "dark" | "light", name: string) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: info.outputPath(`viewer-header-1440-${name}.png`) });
  };
  await shoot("dark", "night");
  await shoot("light", "day");
  await header.getByRole("button", { name: "Copy path" }).click();
  await expect(header.getByRole("button", { name: "Copied" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(join(dir, "src", "deploy.ts"));
});
