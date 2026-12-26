// #5378: one bad space name must not hide a machine's layout, an empty space must open and start its tab, and a bad
// space must close; the whole app against a real e2e host, on desktop and on a phone, with the layout stored as another
// client left it (names that are objects, as the old SDK wrote them).
import { devices, type Locator, type Page } from "@playwright/test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endAgent } from "./agents.ts";
import { getCoreDoc, setCoreDoc } from "./core-doc.ts";
import { expect, test } from "./fixtures.ts";
import { LAYOUT_DOC, treeNode } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";
import { pressShortcut } from "./platform-keys.ts";

test.use({ serviceWorkers: "block" });

const BAD_NAME = { name: "Lanes", on: "local", space: "Lanes" };
const GOOD = ["spc-alpha", "spc-beta", "spc-gamma"];
const started: string[] = [];

/** A shell started straight on the e2e core. */
function startShell(name: string, cwd: string): string {
  const out = hcOn("host", ["run", "--bg", "--name", name, "--cwd", cwd, "--", "env", "PS1=$ ", "sh"]);
  const parsed: unknown = JSON.parse(out);
  if (typeof parsed !== "object" || parsed === null || !("address" in parsed)) throw new Error(out);
  const address = String(parsed.address);
  started.push(address);
  return address;
}

const layoutTab = (id: string, terminal: string) => ({
  id,
  name: "",
  root: { children: [treeNode({ pane: `p-${id}`, terminal })], id, type: "row" },
});

interface SavedSpace {
  readonly id?: string;
  readonly folder?: string;
  readonly name?: unknown;
  readonly tabs?: readonly unknown[];
}

interface SavedLayout {
  readonly spaces?: readonly SavedSpace[];
}

const saved = (): SavedLayout | null => getCoreDoc(LAYOUT_DOC) as SavedLayout | null;
const spaceIn = (doc: SavedLayout | null, id: string): SavedSpace | undefined =>
  (doc?.spaces ?? []).find((each) => each.id === id);
const goodSpaces = (doc: SavedLayout | null): readonly SavedSpace[] =>
  (doc?.spaces ?? []).filter((each) => GOOD.includes(each.id ?? ""));

/** Three good spaces with a live shell each, a bad-name empty space and a bad-name space with one tab. */
function seed(): void {
  const root = mkdtempSync(join(tmpdir(), "space-5378-"));
  const dir = (name: string): string => {
    const path = join(root, name);
    mkdirSync(path, { recursive: true });
    return path;
  };
  const [alphaDir, betaDir, gammaDir, badEmptyDir, badFullDir] = [
    dir("alpha"),
    dir("beta"),
    dir("gamma"),
    dir("bad-empty"),
    dir("bad-full"),
  ];
  const alpha = startShell("s5378-alpha", alphaDir);
  const beta = startShell("s5378-beta", betaDir);
  const gamma = startShell("s5378-gamma", gammaDir);
  const badFull = startShell("s5378-bad-full", badFullDir);
  setCoreDoc(LAYOUT_DOC, {
    spaces: [
      { folder: alphaDir, id: "spc-alpha", name: "alpha", tabs: [layoutTab("tb-alpha", alpha)] },
      { folder: betaDir, id: "spc-beta", name: "beta", tabs: [layoutTab("tb-beta", beta)] },
      { folder: gammaDir, id: "spc-gamma", name: "gamma", tabs: [layoutTab("tb-gamma", gamma)] },
      { folder: badEmptyDir, id: "spc-bad-empty", name: BAD_NAME, tabs: [] },
      { folder: badFullDir, id: "spc-bad-full", name: BAD_NAME, tabs: [layoutTab("tb-bad", badFull)] },
    ],
  });
}

test.afterEach(() => {
  for (const address of started.splice(0)) {
    try {
      endAgent("host", address);
    } catch (error) {
      // A closed space ended the terminal already, or the new tab's space did.
      if (!(error instanceof Error && error.message.includes('"kind":"not_found"'))) throw error;
    }
  }
});

const sidebar = (page: Page) => page.getByRole("complementary", { name: "Workspace" });
const desktopRow = (page: Page, name: string) =>
  sidebar(page).getByRole("button", { name: new RegExp(`^${name}(?: |$)`) });
const phoneRow = (page: Page, name: string): Locator =>
  page.getByRole("button", { name: new RegExp(`^${name}\\b`) }).first();
const focusedTerminal = (page: Page): Locator => page.locator('[data-focused="true"] [data-terminal]');
const ask = (page: Page): Locator => page.getByRole("dialog", { name: "Close space?" });

async function closeSpaceFromMenu(page: Page, row: Locator, name: string, question: string): Promise<void> {
  await row.hover();
  await sidebar(page)
    .getByRole("button", { name: `More for ${name}` })
    .click();
  await page.getByRole("menuitem", { name: "Close space\u2026" }).click();
  await expect(ask(page)).toContainText(question);
  await ask(page).getByRole("button", { name: "Close", exact: true }).click();
  await expect(ask(page)).toBeHidden();
}

test.describe("desktop", () => {
  test("the bad-name layout still lists all its spaces, opens the empty one, starts its new tab there, and closes the bad spaces", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    seed();
    const before = goodSpaces(saved());

    await page.goto("/");
    await Promise.all(
      ["alpha", "beta", "gamma", "bad-empty", "bad-full"].map((name) =>
        expect(desktopRow(page, name)).toBeVisible({ timeout: 20_000 }),
      ),
    );

    // Clicking the empty space selects it and shows it with a way to start a shell in it and to close it.
    await desktopRow(page, "bad-empty").click();
    await expect(desktopRow(page, "bad-empty")).toHaveAttribute("aria-current", "true");
    await expect(page.getByText("Nothing is running in bad-empty")).toBeVisible();
    await expect(page.getByRole("button", { name: "New tab here" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Close space", exact: true })).toBeVisible();

    // Cmd/Ctrl+T starts a terminal in that space and shows it.
    await pressShortcut(page, "tab.new");
    await expect(focusedTerminal(page)).toBeVisible({ timeout: 20_000 });
    const opened = await focusedTerminal(page).getAttribute("data-terminal");
    expect(opened).not.toBeNull();
    await expect.poll(() => spaceIn(saved(), "spc-bad-empty")?.tabs?.length ?? 0, { timeout: 15_000 }).toBe(1);
    const added = spaceIn(saved(), "spc-bad-empty")?.tabs?.[0];
    expect(JSON.stringify(added)).toContain(`"terminal":"${opened ?? ""}"`);
    await expect(page.locator(`[role="tabpanel"]:not([hidden]) [data-terminal="${opened ?? ""}"]`)).toBeVisible({
      timeout: 15_000,
    });
    await expect(desktopRow(page, "bad-empty")).toHaveAttribute("aria-current", "true");
    await expect(page.getByText("Nothing is running in bad-empty")).toBeHidden();
    expect(JSON.stringify(goodSpaces(saved()))).toBe(JSON.stringify(before));

    // Closing the bad-name space with a tab ends its terminal and takes it out of the stored document.
    await closeSpaceFromMenu(page, desktopRow(page, "bad-full"), "bad-full", "bad-full \u2014 1 tab, 1 terminal");
    await expect(desktopRow(page, "bad-full")).toBeHidden();
    await expect.poll(() => spaceIn(saved(), "spc-bad-full") === undefined, { timeout: 15_000 }).toBe(true);

    // Closing the bad-name space that started the new tab takes it too; the three good spaces are unchanged.
    await closeSpaceFromMenu(page, desktopRow(page, "bad-empty"), "bad-empty", "bad-empty \u2014 1 tab, 1 terminal");
    await expect(desktopRow(page, "bad-empty")).toBeHidden();
    await expect.poll(() => (saved()?.spaces ?? []).map((each) => each.id), { timeout: 15_000 }).toEqual(GOOD);
    expect(JSON.stringify(goodSpaces(saved()))).toBe(JSON.stringify(before));
  });
});

const { defaultBrowserType: _engine, ...PHONE } = devices["iPhone 14"];

test.describe("phone at 390x844", () => {
  test.use({ ...PHONE, viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

  test("the same layout lists all its spaces, opens the empty one, and closes both bad names", async ({ page }) => {
    seed();
    const before = goodSpaces(saved());

    await page.goto("/?v=spaces");
    await expect(page.getByRole("heading", { level: 1, name: "Spaces", exact: true })).toBeVisible({
      timeout: 20_000,
    });
    await Promise.all(
      ["alpha", "beta", "gamma", "bad-empty", "bad-full"].map((name) =>
        expect(phoneRow(page, name)).toBeVisible({ timeout: 20_000 }),
      ),
    );

    // The empty bad-name space opens its own screen with New tab here and Close space; Close works there.
    await phoneRow(page, "bad-empty").click();
    await expect(page.getByRole("heading", { level: 1, name: "bad-empty", exact: true })).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByText("Nothing is running in bad-empty")).toBeVisible();
    await expect(page.getByRole("button", { name: "New tab here" })).toBeVisible();
    await page.getByRole("button", { name: "Close space", exact: true }).click();
    await expect(ask(page)).toContainText("bad-empty \u2014 0 tabs, 0 terminals");
    await ask(page).getByRole("button", { name: "Close", exact: true }).click();
    await expect(ask(page)).toBeHidden();
    await expect(page.getByRole("heading", { level: 1, name: "Spaces", exact: true })).toBeVisible({
      timeout: 10_000,
    });
    await expect(phoneRow(page, "bad-empty")).toBeHidden();
    await expect.poll(() => spaceIn(saved(), "spc-bad-empty") === undefined, { timeout: 15_000 }).toBe(true);

    // The bad-name space with a tab closes from the list's row menu.
    await page.getByRole("button", { name: "More for bad-full" }).click();
    await page.getByRole("menuitem", { name: "Close space\u2026" }).click();
    await expect(ask(page)).toContainText("bad-full \u2014 1 tab, 1 terminal");
    await ask(page).getByRole("button", { name: "Close", exact: true }).click();
    await expect(ask(page)).toBeHidden();
    await expect(phoneRow(page, "bad-full")).toBeHidden();
    await expect.poll(() => (saved()?.spaces ?? []).map((each) => each.id), { timeout: 15_000 }).toEqual(GOOD);
    expect(JSON.stringify(goodSpaces(saved()))).toBe(JSON.stringify(before));
  });
});
