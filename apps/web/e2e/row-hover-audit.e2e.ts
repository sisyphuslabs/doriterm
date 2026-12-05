// One rule for pointer feel on every interactive row (#3459 U4, design 3.2 item 3; #3474 found one list breaking it):
//   hit   - the hit box is the drawn box: a pointer inside the row's drawn background reaches the row, one outside does not
//   selected - a selected row looks the same under the pointer: hover never dims or recolours the selected state
//   press - :active never moves or resizes the target's box (press feedback scales an inner element, never the target)
//   timing - hover-in and press-in land on the next frame (no transition), hover-out eases over --duration-micro (120 ms)
// Each row type is swept edge by edge in 0.5 px pointer steps. A violation known today is listed in KNOWN with its
// measured size: its case is marked fixme at run time, so the suite stays green while the finding is open, and the case
// passes by itself once the fix lands (Settings nav: #3476). A violation not in KNOWN fails.
import type { Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentRow, endAgent, startAgent, startIdleShell } from "./agents.ts";
import { setCoreDoc } from "./core-doc.ts";
import { enterExplorer, explorerFiles, seedExplorer } from "./files-explorer-fixture.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { keysBar, openPhoneTerminal, PHONE } from "./phone-key-bar.ts";
import { type Audit, audit, type Rule, type RowCase, violations } from "./row-feel.ts";
import { KNOWN } from "./row-hover-findings.ts";

test.use({ serviceWorkers: "block" });
// Each edge of each row is crossed in 0.5 px steps, about 400 pointer moves a row: a room of rows takes minutes.
test.describe.configure({ timeout: 300_000 });

/** Audits every case, attaches the measurements, fails on a new violation and marks fixme on known ones only. */
async function check(
  page: Page,
  browser: string,
  cases: readonly RowCase[],
  rules: readonly Rule[] = ["hit", "selected", "press", "timing"],
): Promise<void> {
  const known: string[] = [];
  const unknown: string[] = [];
  const audits: Audit[] = [];
  for (const c of cases) {
    // oxlint-disable-next-line no-await-in-loop -- one pointer and one page: each row is swept on its own
    const a = await audit(page, c);
    audits.push(a);
    for (const [rule, what] of Object.entries(violations(a)) as [Rule, string][]) {
      if (!rules.includes(rule)) continue;
      const entry = KNOWN[c.row]?.[rule];
      if (entry === undefined) unknown.push(`${c.row} [${rule}] ${what}`);
      else known.push(`${c.row} [${rule}] ${what} - ${entry.why}`);
    }
  }
  await test.info().attach("row-hover-audit.json", {
    body: JSON.stringify({ browser, audits, known, unknown }, null, 2),
    contentType: "application/json",
  });
  expect(unknown, "violations not in KNOWN").toEqual([]);
  test.fixme(known.length > 0, `known violations (U4 findings): ${known.join(" | ")}`);
}

/** The Settings nav's rows, an unselected one and the selected one, once Settings is open. */
const settingsRows = async (page: Page): Promise<RowCase[]> => {
  await page.goto("/");
  await page.getByRole("link", { name: "Settings" }).click();
  const sections = page.locator("[data-slot=settings-sections]");
  await expect(sections).toBeVisible();
  return [
    { row: "settings nav row", target: sections.locator("button:not([aria-current])").nth(1) },
    { row: "settings nav row (selected)", target: sections.locator('button[aria-current="page"]'), selected: true },
  ];
};

const sidebar = (page: Page) => page.getByRole("complementary", { name: "Workspace" });
const agentsList = (page: Page) => sidebar(page).getByRole("region", { name: "Agents", exact: true });
/** A sidebar row with its trailing actions: the nearest box that holds both the row and its More button. */
const ROW_GROUP = 'div:has(button[aria-label^="More for"])';

test("control: a plain box's edges read within the hit test's own floor", async ({ page, browserName }) => {
  // The probe's floor, measured where nothing but the box can answer: a box at a fractional position, no halo.
  await page.setContent(
    '<div style="position:fixed;left:200.5px;top:100.25px;width:180px;height:32px;background:#888"></div>',
  );
  await check(page, browserName, [{ row: "control box", target: page.locator("div"), touch: true }]);
});

test.describe("desktop, fine pointer", () => {
  const started: string[] = [];
  test.afterEach(() => {
    for (const address of started.splice(0)) endAgent("host", address);
  });

  test("sidebar rows: spaces, agents, an agent's fold and its row actions, the row menu", async ({
    page,
    browserName,
  }) => {
    const unique = `u4-${test.info().repeatEachIndex}`;
    const parent = startIdleShell("host", `${unique}-lead`, `${unique}-a`);
    started.push(parent);
    started.push(startAgent("host", `${unique}-sub`, "idle", `${unique}-a`, parent));
    started.push(startIdleShell("host", `${unique}-other`, `${unique}-b`));
    await page.goto("/");
    const lead = agentRow(agentsList(page), `${unique}-lead`, false);
    const other = agentRow(agentsList(page), `${unique}-other`, false);
    await expect(lead).toBeVisible({ timeout: 20_000 });
    await expect(other).toBeVisible({ timeout: 20_000 });
    await lead.click();
    await expect(lead).toHaveAttribute("aria-current", "true");
    const machine = sidebar(page).locator("section[aria-label]").first();
    const spaceRow = (space: string) => machine.locator("button:not([aria-label])").filter({ hasText: space });
    const selectedSpace = spaceRow(`${unique}-a`);
    const otherSpace = spaceRow(`${unique}-b`);
    await expect(selectedSpace).toHaveAttribute("aria-current", "true");
    const machineHeader = machine.getByRole("button").first();
    // Hidden (visibility) once the pointer leaves its row, so out of the accessibility tree: found by its label.
    const more = page.locator(`button[aria-label="More for ${unique}-other"]`);
    const otherBox = async () => {
      const box = await other.boundingBox();
      if (box === null) throw new Error("the agent row has no box");
      return { x: box.x + 24, y: box.y + box.height / 2 };
    };
    const menuItem = page.getByRole("menu").getByRole("menuitem").first();
    await check(page, browserName, [
      { row: "sidebar space row", target: otherSpace, scope: ROW_GROUP },
      { row: "sidebar space row (selected)", target: selectedSpace, scope: ROW_GROUP, selected: true },
      { row: "sidebar agent row", target: other, scope: ROW_GROUP },
      { row: "sidebar agent row (selected)", target: lead, scope: ROW_GROUP, selected: true },
      { row: "sidebar machine header", target: machineHeader },
      { row: "agent fold", target: sidebar(page).locator("[data-agent-fold]").first() },
      {
        row: "agent row action button",
        target: more,
        prepare: async () => {
          const at = await otherBox();
          await page.mouse.move(at.x, at.y);
        },
        rest: otherBox,
      },
      {
        row: "menu item",
        target: menuItem,
        prepare: async () => {
          if (await page.getByRole("menu").isVisible()) return;
          await other.click({ button: "right" });
          await expect(menuItem).toBeVisible();
        },
        rest: async () => {
          const box = await page.getByRole("menu").boundingBox();
          if (box === null) throw new Error("the menu has no box");
          return { x: box.x + box.width + 120, y: box.y + 8 };
        },
      },
    ]);
  });

  test("tab bar: a tab, the selected tab and its Close button", async ({ page, browserName }) => {
    await page.goto("/");
    await openNewTerminal(page);
    await openNewTerminal(page);
    const strip = page.getByRole("tablist", { name: "Tabs" });
    const selected = strip.getByRole("tab", { selected: true });
    const other = strip.getByRole("tab", { selected: false }).last();
    await check(page, browserName, [
      { row: "tab bar tab", target: other, drawn: "[data-tab-id]", scope: "[data-tab-id]", gapFill: "[data-tab-id]" },
      {
        row: "tab bar tab (selected)",
        target: selected,
        drawn: "[data-tab-id]",
        scope: "[data-tab-id]",
        selected: true,
        gapFill: "[data-tab-id]",
      },
      { row: "tab close button", target: page.locator("[data-tab-close]").first() },
    ]);
  });

  // Split by rule so the three #3476 fixes pass on their own once it lands, while the timing finding stays open.
  test("Settings nav rows: hit box, selected over hover, press (#3474, #3476)", async ({ page, browserName }) => {
    await check(page, browserName, await settingsRows(page), ["hit", "selected", "press"]);
  });
  test("Settings nav rows: hover and press timing", async ({ page, browserName }) => {
    await check(page, browserName, await settingsRows(page), ["timing"]);
  });

  test("list rows: file tree rows", async ({ page, browserName }) => {
    const files = explorerFiles();
    try {
      seedExplorer(files.folder);
      await enterExplorer(page);
      const readme = page.getByRole("treeitem", { name: "README.md", exact: true });
      const pkg = page.getByRole("treeitem", { name: "package.json", exact: true });
      await readme.click();
      await expect(readme).toHaveAttribute("aria-selected", "true");
      await check(page, browserName, [
        { row: "file tree row", target: pkg },
        { row: "file tree row (selected)", target: readme, selected: true },
      ]);
    } finally {
      files.dispose();
    }
  });

  test("list rows: changed files and the inspector's tabs", async ({ page, browserName }) => {
    const dir = changedRepo();
    try {
      setCoreDoc("doriterm.ui", { v: 1 });
      await page.goto("/");
      const terminal = await openNewTerminal(page);
      await terminal.getByRole("textbox").focus();
      await page.keyboard.type(`cd '${dir}'`);
      await page.keyboard.press("Enter");
      await page.getByRole("button", { name: "Show inspector" }).click({ timeout: 15_000 });
      await page.getByRole("tab", { name: "Changes" }).click();
      const list = page.getByRole("list", { name: "Changed files" });
      await expect(list.getByRole("button")).toHaveCount(2, { timeout: 15_000 });
      const first = list.getByRole("button").first();
      await first.click();
      await expect(first).toHaveAttribute("aria-current", "true");
      const inspectorTabs = page.getByRole("tab", { name: "Changes" }).locator("xpath=..");
      await check(page, browserName, [
        { row: "changed file row", target: list.getByRole("button").last() },
        { row: "changed file row (selected)", target: first, selected: true },
        {
          row: "inspector tab",
          target: inspectorTabs.getByRole("tab", { selected: false }).first(),
          gapFill: '[role="tab"]',
        },
        {
          row: "inspector tab (selected)",
          target: page.getByRole("tab", { name: "Changes" }),
          selected: true,
          gapFill: '[role="tab"]',
        },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

test.describe("phone, touch", () => {
  test.use({ ...PHONE });

  test("key bar keys", async ({ page, browserName }) => {
    await openPhoneTerminal(page);
    const keys = keysBar(page).getByRole("button");
    await check(page, browserName, [
      { row: "key bar key", target: keys.nth(1), touch: true },
      { row: "key bar key (keyboard toggle)", target: keys.last(), touch: true },
    ]);
  });
});

/** A repository with one edited and one new file, for the Changes list. */
function changedRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "u4-changes-"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.com", ...args], { cwd: dir });
  git("init", "-q", "-b", "main");
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src/app.ts"), "export const app = 1;\n");
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  writeFileSync(join(dir, "src/app.ts"), "export const app = 2;\n");
  writeFileSync(join(dir, "notes.md"), "# Notes\n");
  return dir;
}
