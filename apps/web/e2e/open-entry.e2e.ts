import type { Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, openNewTerminal, pressNewTab, terminalCount, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { clearLayout } from "./layout-doc.ts";
import { endOwnTerminals } from "./own-terminals.ts";

endOwnTerminals();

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

test("+ lists every kind of pane as peers: Terminal, File, Files, Diff, Devices, Sessions; a browser tab has no Browser (#3201, #3330, #3394)", async ({
  page,
}) => {
  await page.goto("/");
  await openNewTerminal(page);
  await plus(page).click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText([/^Terminal/, "File", "Files", "Diff", /^Devices/, /^Sessions/]);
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

test("File lists the space's files; Enter opens the one picked as a file pane in a tab of its own (#3201, #3330)", async ({
  page,
}) => {
  const dir = folder();
  await terminalIn(page, dir);
  const tabs = await page.getByRole("tab").count();
  await plus(page).click();
  await page.getByRole("menu").getByRole("menuitem", { name: "File", exact: true }).click();
  const picker = page.getByRole("combobox", { name: "Command" });
  await expect(picker).toBeFocused();
  await expect(picker).toHaveAttribute("placeholder", "Open a file");
  // Only files: a command's name lists nothing here.
  await expect(page.getByRole("option", { name: /^a-first\.md/ })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("option", { name: /^New tab/ })).toHaveCount(0);
  await picker.fill("second");
  await page.keyboard.press("Enter");
  // From the app, as + Terminal: a tab of its own.
  await expect(page.getByRole("tab")).toHaveCount(tabs + 1);
  const pane = page.locator('[role="tabpanel"]:not([hidden]) section[data-pane-kind="viewer"]');
  await expect(pane).toContainText("open me", { timeout: 15_000 });
  await expect(page.locator('[role="tabpanel"]:not([hidden]) [data-terminal]')).toHaveCount(0);
});

test("Diff lists the space's changed files; Enter opens the picked file's diff in a tab of its own (#3330)", async ({
  page,
}) => {
  const dir = folder();
  execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.com", "add", "-A"], { cwd: dir });
  execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.com", "commit", "-q", "-m", "init"], {
    cwd: dir,
  });
  writeFileSync(join(dir, "b-second.md"), "open me\nchanged\n");
  await terminalIn(page, dir);
  const tabs = await page.getByRole("tab").count();
  await plus(page).click();
  await page.getByRole("menu").getByRole("menuitem", { name: "Diff" }).click();
  await expect(page.getByRole("combobox", { name: "Command" })).toHaveAttribute(
    "placeholder",
    "Open a changed file's diff",
  );
  await page.getByRole("option", { name: /^b-second\.md/ }).click({ timeout: 15_000 });
  await expect(page.getByRole("tab")).toHaveCount(tabs + 1);
  await expect(
    page
      .locator(
        '[role="tabpanel"]:not([hidden]) section[data-pane-kind="diff"] header, [role="tabpanel"]:not([hidden]) section[data-pane-kind="diff"]',
      )
      .first(),
  ).toContainText("b-second.md", { timeout: 15_000 });
});

test("Diff says why when the space's folder is no git repository (#5945)", async ({ page }) => {
  await terminalIn(page, realpathSync(mkdtempSync(join(tmpdir(), "open-entry-e2e-"))));
  await plus(page).click();
  await page.getByRole("menu").getByRole("menuitem", { name: "Diff" }).click();
  await expect(page.getByRole("option", { name: /^Can't read changes/ })).toContainText("not a git repository", {
    timeout: 15_000,
  });
});

for (const [item, kind] of [
  ["Devices", "devices"],
  ["Sessions", "sessions"],
] as const) {
  test(`${item} opens from + as a pane in a tab of its own (#3330)`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await openNewTerminal(page);
    const tabs = await page.getByRole("tab").count();
    await plus(page).click();
    await page
      .getByRole("menu")
      .getByRole("menuitem", { name: new RegExp(`^${item}`) })
      .click();
    await expect(page.getByRole("tab")).toHaveCount(tabs + 1);
    await expect(page.locator(`[role="tabpanel"]:not([hidden]) section[data-pane-kind="${kind}"]`)).toBeVisible({
      timeout: 15_000,
    });
  });
}

// The feed can list a terminal before its run answers. With nothing saved yet the terminal is then shown in a tab of no
// document, and a view opened there got a space of its own, which the run's answer took off the screen.
test("Sessions opened before the first terminal's run answers stays in view, in the terminal's space", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  clearLayout();
  const link = await routeHcSocket(page);
  await page.goto("/");
  const count = await terminalCount(page);
  const releaseAnswer = link.holdFromHost('"result":{"address"');
  await pressNewTab(
    page
      .getByRole("button", { name: "New tab" })
      .or(page.getByRole("button", { name: "New terminal" }))
      .first(),
  );
  await count.grown();
  await expect(page.locator("#tab-panel-transient")).toBeVisible({ timeout: 15_000 });
  await plus(page).click();
  await page
    .getByRole("menu")
    .getByRole("menuitem", { name: /^Sessions/ })
    .click();
  const sessions = page.locator('[role="tabpanel"]:not([hidden]) section[data-pane-kind="sessions"]');
  await expect(sessions).toBeVisible({ timeout: 15_000 });

  releaseAnswer();
  // The start settles once its terminal is placed, which puts the box that held its keys away.
  await expect(page.locator("[data-type-ahead]")).toHaveAttribute("inert", "");
  await expect(page.getByRole("tab")).toHaveCount(2);
  await expect(sessions).toBeVisible();
});

test("Open file from the palette does the same as the menu's File (#3201)", async ({ page }) => {
  const dir = folder();
  await terminalIn(page, dir);
  await page.getByRole("button", { name: "Command palette" }).first().click();
  await page.getByRole("combobox", { name: "Command" }).fill("Open file");
  await page.getByRole("option", { name: /^Open file/ }).click();
  await expect(page.getByRole("combobox", { name: "Command" })).toHaveAttribute("placeholder", "Open a file");
  await expect(page.getByRole("option", { name: /^a-first\.md/ })).toBeVisible({ timeout: 15_000 });
});
