import type { Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { getCoreDoc, updateCoreDoc } from "./core-doc.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

/** A repository with one committed file changed since, as an agent leaves it (design, screen 1). */
function repo(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "files-e2e-")));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.email=e2e@test", "-c", "user.name=e2e", ...args], { cwd: dir });
  git("init", "-q");
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "deploy.ts"), "export const target = 'staging';\n");
  writeFileSync(join(dir, "README.md"), "# site\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  writeFileSync(join(dir, "src", "deploy.ts"), "export const target = 'production';\n");
  return dir;
}

async function filesFor(page: Page, dir: string) {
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
  return tree;
}

test("a changed file opened from Files shows read-only beside the terminal, marked modified (#3123)", async ({
  page,
}, info) => {
  const dir = repo();
  const tree = await filesFor(page, dir);
  await expect(tree.getByRole("treeitem", { name: "README.md" })).toBeVisible();
  await tree.getByRole("treeitem", { name: "src" }).click();
  const deploy = tree.getByRole("treeitem", { name: "deploy.ts, modified" });
  await expect(deploy).toBeVisible({ timeout: 15_000 });
  await deploy.click();
  const viewer = page.getByRole("region", { name: "deploy.ts viewer" });
  await expect(viewer.locator('[data-slot="viewer-text"]')).toContainText("production", { timeout: 15_000 });
  await expect(deploy).toHaveAttribute("aria-selected", "true");
  const terminalBox = await page.locator("[data-terminal]").first().boundingBox();
  const viewerBox = await viewer.boundingBox();
  expect(terminalBox !== null && viewerBox !== null && viewerBox.x > terminalBox.x + terminalBox.width - 1).toBe(true);
  await tree.getByRole("treeitem", { name: "README.md" }).click();
  await expect(page.getByRole("region", { name: "README.md viewer" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("region", { name: "deploy.ts viewer" })).toHaveCount(0);
  await expect(page.locator("[data-terminal]").first()).toBeVisible();
  await deploy.click();
  await expect(viewer.locator('[data-slot="viewer-text"]')).toContainText("production");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: info.outputPath("files-inspector-1440-night.png") });
  await page.emulateMedia({ colorScheme: "light" });
  await page.screenshot({ path: info.outputPath("files-inspector-1440-day.png") });
  await expect(tree.getByRole("treeitem", { name: ".git" })).toHaveCount(0);
  await page.setViewportSize({ width: 768, height: 1024 });
  await expect(tree).toBeVisible();
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: info.outputPath("files-inspector-768-night.png") });
  await page.emulateMedia({ colorScheme: "light" });
  await page.screenshot({ path: info.outputPath("files-inspector-768-day.png") });
});

test("on a core without file.watch Files says live updates need a newer core, and reads again on focus (#3123)", async ({
  page,
}) => {
  const dir = repo();
  const tree = await filesFor(page, dir);
  await expect(page.locator('[data-slot="files-needs-core"]')).toHaveText(
    "Live updates need a newer core. Files refreshes when this window is focused.",
  );
  writeFileSync(join(dir, "NEW.md"), "new\n");
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  await expect(tree.getByRole("treeitem", { name: "NEW.md, untracked" })).toBeVisible({ timeout: 15_000 });
});

test("the tree is one Tab stop: arrows move, ArrowRight opens a folder, Enter opens a file (#3123)", async ({
  page,
}) => {
  const dir = repo();
  const tree = await filesFor(page, dir);
  const src = tree.getByRole("treeitem", { name: "src" });
  await src.focus();
  await page.keyboard.press("ArrowRight");
  await expect(src).toHaveAttribute("aria-expanded", "true");
  await expect(tree.getByRole("treeitem", { name: "deploy.ts, modified" })).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("ArrowDown");
  await expect(tree.getByRole("treeitem", { name: "deploy.ts, modified" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "deploy.ts viewer" })).toBeVisible({ timeout: 15_000 });
  await expect(tree.locator('[role="treeitem"][tabindex="0"]')).toHaveCount(1);
});

/** The `doriterm.ui` document with every saved Files tree's `expanded` set to `expanded`, as an agent's dt.files call writes it. */
const withExpanded = (doc: unknown, expanded: readonly string[]): unknown => {
  if (typeof doc !== "object" || doc === null || !("inspector" in doc)) throw new Error("no inspector state saved");
  const spaces = doc.inspector;
  if (typeof spaces !== "object" || spaces === null) throw new Error("no inspector state saved");
  const next = Object.fromEntries(
    Object.entries(spaces).map(([space, state]) => {
      const files: unknown = typeof state === "object" && state !== null && "files" in state ? state.files : undefined;
      return [space, typeof files === "object" && files !== null ? { ...state, files: { ...files, expanded } } : state];
    }),
  );
  return { ...doc, inspector: next };
};

test("an open Files tree follows folders another client expands and collapses (doriterm-ultimate#82)", async ({
  page,
}) => {
  const dir = repo();
  const tree = await filesFor(page, dir);
  const src = tree.getByRole("treeitem", { name: "src" });
  await src.click();
  const deploy = tree.getByRole("treeitem", { name: "deploy.ts, modified" });
  await expect(deploy).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => JSON.stringify(getCoreDoc("doriterm.ui"))).toContain('"expanded":["src"]');

  updateCoreDoc("doriterm.ui", (doc) => withExpanded(doc, []));
  await expect(deploy).toHaveCount(0, { timeout: 15_000 });
  await expect(src).toHaveAttribute("aria-expanded", "false");

  updateCoreDoc("doriterm.ui", (doc) => withExpanded(doc, ["src"]));
  await expect(deploy).toBeVisible({ timeout: 15_000 });

  await src.click();
  await expect(deploy).toHaveCount(0);
  await expect.poll(() => JSON.stringify(getCoreDoc("doriterm.ui"))).toContain('"expanded":[]');
  await expect(deploy).toHaveCount(0);
});

/** The saved Files state of the space listing `folder`, as another client reads it from `doriterm.ui`. */
const filesOf = (doc: unknown, folder: string): Record<string, unknown> | undefined => {
  const spaces = typeof doc === "object" && doc !== null && "inspector" in doc ? doc.inspector : undefined;
  if (typeof spaces !== "object" || spaces === null) return undefined;
  for (const state of Object.values(spaces)) {
    const files: unknown = typeof state === "object" && state !== null && "files" in state ? state.files : undefined;
    if (typeof files === "object" && files !== null && "folder" in files && files.folder === folder)
      return { ...files };
  }
  return undefined;
};

/** The `doriterm.ui` document with the filter of the space listing `folder` set (or cleared with ""), as dt.files.filter writes it. */
const withFilter = (doc: unknown, folder: string, filter: string): unknown => {
  if (typeof doc !== "object" || doc === null || !("inspector" in doc)) throw new Error("no inspector state saved");
  const spaces = doc.inspector;
  if (typeof spaces !== "object" || spaces === null) throw new Error("no inspector state saved");
  const next = Object.fromEntries(
    Object.entries(spaces).map(([space, state]) => {
      const files: unknown = typeof state === "object" && state !== null && "files" in state ? state.files : undefined;
      if (typeof files !== "object" || files === null || !("folder" in files) || files.folder !== folder)
        return [space, state];
      const { filter: _, ...rest } = { filter: undefined, ...files };
      return [space, { ...state, files: filter === "" ? rest : { ...rest, filter } }];
    }),
  );
  return { ...doc, inspector: next };
};

test("the Files filter shows matching files; a filter another client writes fills the field (doriterm-ultimate#82)", async ({
  page,
}, info) => {
  const dir = repo();
  const tree = await filesFor(page, dir);
  await tree.getByRole("treeitem", { name: "src" }).click();
  await expect(tree.getByRole("treeitem", { name: "deploy.ts, modified" })).toBeVisible({ timeout: 15_000 });

  const field = page.getByRole("searchbox", { name: "Filter files" });
  await field.fill("deploy");
  await expect(tree.getByRole("treeitem", { name: "README.md" })).toHaveCount(0);
  await expect(tree.getByRole("treeitem", { name: "deploy.ts, modified" })).toBeVisible();
  await expect.poll(() => filesOf(getCoreDoc("doriterm.ui"), dir)?.["filter"]).toBe("deploy");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: info.outputPath("files-filter-1440-night.png") });

  updateCoreDoc("doriterm.ui", (doc) => withFilter(doc, dir, "readme"));
  await expect(field).toHaveValue("readme", { timeout: 15_000 });
  await expect(tree.getByRole("treeitem", { name: "README.md" })).toBeVisible();
  await expect(tree.getByRole("treeitem", { name: "deploy.ts, modified" })).toHaveCount(0);

  await field.press("Escape");
  await expect(field).toHaveValue("");
  await expect(tree.getByRole("treeitem", { name: "deploy.ts, modified" })).toBeVisible();
  await expect.poll(() => filesOf(getCoreDoc("doriterm.ui"), dir)).toBeDefined();
  await expect.poll(() => filesOf(getCoreDoc("doriterm.ui"), dir)?.["filter"]).toBeUndefined();
});
