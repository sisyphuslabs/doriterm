import { atRest } from "./at-rest.ts";
import type { Locator, Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { expect, openNewTerminal, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.email=e2e@test", "-c", "user.name=e2e", ...args], { cwd });

interface Seeded {
  readonly name: string;
  readonly dir: string;
  readonly feat: string;
  readonly fix: string;
}

/**
 * A repository with two linked worktrees: `feat` clean and one commit ahead of main, `fix` with a changed file. Its name
 * is the run's own, since Create puts a worktree in the core's real `~/.herdr/worktrees/<repo>/`.
 */
function seeded(): Seeded {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "worktrees-e2e-")));
  const name = `site-${crypto.randomUUID().slice(0, 8)}`;
  const dir = join(root, name);
  execFileSync("git", ["init", "-q", "-b", "main", dir]);
  writeFileSync(join(dir, "README.md"), "# site\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "init");
  const feat = join(root, `${name}-feat`);
  const fix = join(root, `${name}-fix`);
  git(dir, "worktree", "add", "-q", "-b", "feat", feat);
  git(feat, "branch", "-q", "--set-upstream-to=main");
  git(feat, "commit", "-q", "--allow-empty", "-m", "feat work");
  git(dir, "worktree", "add", "-q", "-b", "fix", fix);
  writeFileSync(join(fix, "README.md"), "# site, fixed\n");
  return { name, dir, feat, fix };
}

/** A folder as the tab shows it: from the core's home (the e2e core runs with this process's HOME, #3220) as `~/`. */
const shown = (folder: string): string =>
  folder.startsWith(`${homedir()}/`) ? `~${folder.slice(homedir().length)}` : folder;

/** Takes back what Create made under the real home: this run's folder, then each parent it left empty. */
function dropMade(name: string): void {
  const made = join(homedir(), ".herdr", "worktrees", name);
  rmSync(made, { recursive: true, force: true });
  for (const folder of [join(homedir(), ".herdr", "worktrees"), join(homedir(), ".herdr")]) {
    if (existsSync(folder) && readdirSync(folder).length === 0) rmdirSync(folder);
  }
}

/** A space is named after its terminal's folder; the status bar says which space is in view. */
const spaceRows = (page: Page, name: string) =>
  page
    .getByRole("complementary", { name: "Workspace" })
    .getByRole("region", { name: "Spaces" })
    .getByRole("button", { name: new RegExp(`^${name} `) });
const inView = (page: Page, name: string) =>
  expect(page.getByRole("contentinfo").getByText(name, { exact: true })).toBeVisible({ timeout: 15_000 });

const STATES = ["Clean", "Clean \u00b7 1 ahead", "1 changed"];

async function worktreesFor(page: Page, dir: string) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem("doriface.appearance", JSON.stringify({ mode: "system" })));
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`cd '${dir}'`);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Show inspector" }).click({ timeout: 15_000 });
  await page.getByRole("tab", { name: "Worktrees" }).click();
  const list = page.getByRole("list", { name: "Worktrees" });
  await expect(list.getByRole("button", { name: /^main,/ })).toBeVisible({ timeout: 15_000 });
  return list;
}

/** A capture of one scheme from a fresh load, once the list is read and no theme transition is still running. */
async function capture(page: Page, list: Locator, scheme: "dark" | "light", path: string) {
  await page.emulateMedia({ colorScheme: scheme });
  await page.reload();
  await expect(list.locator('[data-slot="worktree-state"]')).toHaveText(STATES, { timeout: 15_000 });
  // Every finite motion settled (atRest); an endless one, such as the blinking cursor, is not waited on.
  await atRest(page);
  await page.screenshot({ path });
}

test("Worktrees lists every checkout with its state, opens one as a new space and switches to it after (#3209)", async ({
  page,
}, info) => {
  const { name, dir, feat, fix } = seeded();
  const list = await worktreesFor(page, dir);
  const feature = list.getByRole("button", { name: /^feat,/ });
  await expect(list.locator('[data-slot="worktree-state"]')).toHaveText(
    ["Clean", "Clean \u00b7 1 ahead", "1 changed"],
    {
      timeout: 15_000,
    },
  );
  await expect(feature).toContainText(shown(feat));
  await expect(list.getByRole("button", { name: /^fix,/ })).toContainText(shown(fix));
  await expect(list.getByRole("button", { name: "Remove feat" })).toBeVisible();
  await expect(list.getByRole("button", { name: "Remove fix" })).toHaveCount(0);
  await expect(list.getByRole("button", { name: "Remove main" })).toHaveCount(0);
  await capture(page, list, "dark", info.outputPath("worktrees-inspector-1440-night.png"));
  await capture(page, list, "light", info.outputPath("worktrees-inspector-1440-day.png"));

  await feature.click();
  await inView(page, `${name}-feat`);
  await expect(spaceRows(page, `${name}-feat`)).toHaveCount(1);
  await spaceRows(page, name).click();
  await inView(page, name);
  await expect(feature).toHaveAttribute("aria-current", "true", { timeout: 15_000 });
  await expect(list.getByRole("button", { name: "Remove feat" })).toHaveCount(0);
  await feature.click();
  await inView(page, `${name}-feat`);
  await expect(spaceRows(page, `${name}-feat`)).toHaveCount(1);
});

test("a new worktree is made from a branch name and opens as a space; a clean one is removed after asking (#3209)", async ({
  page,
}) => {
  const { name, dir, feat } = seeded();
  try {
    const list = await worktreesFor(page, dir);
    await page.getByRole("textbox", { name: "Branch for a new worktree" }).fill("bad..name");
    await page.getByRole("button", { name: "Create" }).click();
    await expect(page.getByRole("alert")).toContainText("not a valid branch name", { timeout: 15_000 });

    await list.getByRole("button", { name: "Remove feat" }).click();
    const dialog = page.getByRole("dialog", { name: "Remove worktree feat?" });
    await expect(dialog).toContainText(`Deletes ${shown(feat)}. The branch and its commits stay.`);
    await dialog.getByRole("button", { name: "Remove" }).click();
    await expect(dialog).toHaveCount(0, { timeout: 15_000 });
    await expect(list.getByRole("button", { name: /^feat,/ })).toHaveCount(0, { timeout: 15_000 });
    expect(existsSync(feat)).toBe(false);
    expect(execFileSync("git", ["branch", "--list", "feat"], { cwd: dir, encoding: "utf8" })).toContain("feat");

    await page.getByRole("textbox", { name: "Branch for a new worktree" }).fill("e2e/new");
    await page.getByRole("button", { name: "Create" }).click();
    await inView(page, "e2e-new");
    await spaceRows(page, name).click();
    await inView(page, name);
    const made = list.getByRole("button", { name: `e2e/new, ~/.herdr/worktrees/${name}/e2e-new, open, Clean` });
    await expect(made).toHaveAttribute("aria-current", "true", { timeout: 15_000 });
  } finally {
    dropMade(name);
  }
});

test("a folder outside git says so with Retry, never an empty list (#3209)", async ({ page }) => {
  const plain = realpathSync(mkdtempSync(join(tmpdir(), "worktrees-e2e-plain-")));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`cd '${plain}'`);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Show inspector" }).click({ timeout: 15_000 });
  await page.getByRole("tab", { name: "Worktrees" }).click();
  await expect(page.getByText("No worktrees here")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("not a git repository", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
});
