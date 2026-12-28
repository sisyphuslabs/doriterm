// #5388: with ids shared or missing, closing a tab or space closes exactly the one picked: strip button, tab menu,
// middle click, keyboard, close others/right, and the row menu, against the real e2e host.
import { devices, type Page } from "@playwright/test";
import { endAgent, startShell } from "./agents.ts";
import { getCoreDoc, setCoreDoc } from "./core-doc.ts";
import { stateOn } from "./ended-terminal.ts";
import { expect, test } from "./fixtures.ts";
import { LAYOUT_DOC, treeNode } from "./layout-doc.ts";
import { pressShortcut } from "./platform-keys.ts";

test.use({ serviceWorkers: "block" });

const SAID = "This tab could not be told apart from another with the same id, so it was not closed.";
const started: string[] = [];

const layoutTab = (id: string, name: string, terminal: string, pane: string) => ({
  id,
  name,
  root: { children: [treeNode({ pane, terminal })], id, type: "row" },
});

interface Saved {
  readonly spaces?: readonly {
    readonly name?: string;
    readonly tabs?: readonly { readonly name?: string }[];
  }[];
}

const saved = (): Saved | null => getCoreDoc(LAYOUT_DOC) as Saved | null;
const savedNames = (): readonly string[] => (saved()?.spaces ?? []).map((each) => each.name ?? "");
const savedTabs = (spaceName: string): readonly unknown[] =>
  (saved()?.spaces ?? []).find((each) => each.name === spaceName)?.tabs ?? [];
const savedTabNames = (): readonly string[] => ((saved()?.spaces ?? [])[0]?.tabs ?? []).map((each) => each.name ?? "");

const row = (page: Page, name: string) =>
  page.getByRole("complementary", { name: "Workspace" }).getByRole("button", { name: new RegExp(`^${name}(?: |$)`) });
const tabBar = (page: Page) => page.getByRole("tablist", { name: "Tabs" });
const tabNamed = (page: Page, name: string) => tabBar(page).getByRole("tab", { name: new RegExp(name) });

function startShells(names: readonly string[]): readonly string[] {
  const addresses = names.map((name) => startShell("host", name));
  started.push(...addresses);
  return addresses;
}

function seedSpaces(): void {
  const [twinOne, twinTwo] = startShells(["twin-one-sh", "twin-two-sh"]);
  setCoreDoc(LAYOUT_DOC, {
    spaces: [
      {
        folder: "",
        id: "dup-space",
        name: "twin-one",
        tabs: [layoutTab("tb-one", "twin-one-tab", twinOne ?? "", "p-a")],
      },
      {
        folder: "",
        id: "dup-space",
        name: "twin-two",
        tabs: [layoutTab("tb-two", "twin-two-tab", twinTwo ?? "", "p-b")],
      },
      { folder: "", id: "", name: "none-one", tabs: [] },
      { folder: "", name: "none-two", tabs: [] },
    ],
  });
}

function seedTabs(
  tabs: readonly {
    readonly id: string;
    readonly name: string;
    readonly terminal: string;
    readonly pane: string;
  }[],
): void {
  setCoreDoc(LAYOUT_DOC, {
    spaces: [
      {
        folder: "",
        id: "spc-tabs",
        name: "twin-tabs",
        tabs: tabs.map((tab) => layoutTab(tab.id, tab.name, tab.terminal, tab.pane)),
      },
    ],
  });
}

function seedPair(): readonly [string, string] {
  const [first, second] = startShells(["tab-first-sh", "tab-second-sh"]);
  seedTabs([
    { id: "tb-dup", name: "first", terminal: first ?? "", pane: "p-a" },
    { id: "tb-dup", name: "second", terminal: second ?? "", pane: "p-b" },
  ]);
  return [first ?? "", second ?? ""];
}

test.afterEach(() => {
  for (const address of started.splice(0)) {
    try {
      endAgent("host", address);
    } catch (error) {
      if (!(error instanceof Error && error.message.includes('"kind":"not_found"'))) throw error;
    }
  }
});

test.describe("desktop", () => {
  test("each of two spaces sharing an id (or none) closes on its own from its row menu", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    seedSpaces();
    await page.goto("/");
    await Promise.all(
      ["twin-one", "twin-two", "none-one", "none-two"].map((name) =>
        expect(row(page, name)).toBeVisible({ timeout: 20_000 }),
      ),
    );

    const closeFromMenu = async (name: string, question: string): Promise<void> => {
      await row(page, name).hover();
      await page
        .getByRole("complementary", { name: "Workspace" })
        .getByRole("button", { name: `More for ${name}` })
        .click();
      await page.getByRole("menuitem", { name: "Close space\u2026" }).click();
      const ask = page.getByRole("dialog", { name: "Close space?" });
      await expect(ask).toContainText(question);
      await ask.getByRole("button", { name: "Close", exact: true }).click();
      await expect(ask).toBeHidden();
      await expect(row(page, name)).toBeHidden();
    };

    await closeFromMenu("twin-two", "twin-two \u2014 1 tab, 1 terminal");
    await expect(row(page, "twin-one")).toBeVisible();
    await expect.poll(savedNames).toEqual(["twin-one", "none-one", "none-two"]);
    expect(savedTabs("twin-one")).toHaveLength(1);

    await closeFromMenu("none-two", "none-two \u2014 0 tabs, 0 terminals");
    await expect(row(page, "none-one")).toBeVisible();
    await expect.poll(savedNames).toEqual(["twin-one", "none-one"]);
  });

  test("the strip's close button closes only the picked tab among two sharing an id, and ends only its terminal", async ({
    page,
  }) => {
    const [first, second] = seedPair();
    await page.goto("/");
    await expect(tabNamed(page, "first")).toBeVisible({ timeout: 20_000 });
    await expect(tabNamed(page, "second")).toBeVisible();

    await tabNamed(page, "second").hover();
    await page.getByRole("button", { name: "Close second" }).click();

    await expect.poll(savedTabNames, { timeout: 15_000 }).toEqual(["first"]);
    await expect(tabNamed(page, "second")).toHaveCount(0);
    await expect(tabNamed(page, "first")).toBeVisible();
    await expect(page.getByText(SAID)).toHaveCount(0);
    await expect.poll(() => stateOn("host", second), { timeout: 15_000 }).not.toBe("live");
    expect(stateOn("host", first)).toBe("live");
  });

  test("the tab menu's Close tab closes only the picked tab among two sharing an id", async ({ page }) => {
    seedPair();
    await page.goto("/");
    await expect(tabNamed(page, "second")).toBeVisible({ timeout: 20_000 });

    await tabNamed(page, "second").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Close tab", exact: true }).click();

    await expect.poll(savedTabNames, { timeout: 15_000 }).toEqual(["first"]);
    await expect(tabNamed(page, "second")).toHaveCount(0);
    await expect(tabNamed(page, "first")).toBeVisible();
    await expect(page.getByText(SAID)).toHaveCount(0);
  });

  test("a middle click closes only the picked tab among two sharing an id", async ({ page }) => {
    seedPair();
    await page.goto("/");
    await expect(tabNamed(page, "second")).toBeVisible({ timeout: 20_000 });

    await tabNamed(page, "second").click({ button: "middle" });

    await expect.poll(savedTabNames, { timeout: 15_000 }).toEqual(["first"]);
    await expect(tabNamed(page, "second")).toHaveCount(0);
    await expect(tabNamed(page, "first")).toBeVisible();
    await expect(page.getByText(SAID)).toHaveCount(0);
  });

  test("the keyboard shortcut closes the tab in view: the highlighted first of two sharing an id, and only it", async ({
    page,
  }) => {
    const [first] = seedPair();
    await page.goto("/");
    await expect(tabNamed(page, "first")).toHaveAttribute("aria-selected", "true", {
      timeout: 20_000,
    });
    await expect(tabNamed(page, "second")).toHaveAttribute("aria-selected", "false");

    await pressShortcut(page, "tab.close");

    await expect.poll(savedTabNames, { timeout: 15_000 }).toEqual(["second"]);
    await expect(tabNamed(page, "first")).toHaveCount(0);
    await expect(tabNamed(page, "second")).toBeVisible();
    await expect(tabNamed(page, "second")).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => stateOn("host", first), { timeout: 15_000 }).not.toBe("live");
  });

  test("Close other tabs closes exactly the other tabs, leaving the picked one of two sharing an id", async ({
    page,
  }) => {
    const [anchor, first, second] = startShells(["anchor-sh", "first-sh", "second-sh"]);
    seedTabs([
      { id: "tb-anchor", name: "anchor", terminal: anchor ?? "", pane: "p-0" },
      { id: "tb-dup", name: "first", terminal: first ?? "", pane: "p-1" },
      { id: "tb-dup", name: "second", terminal: second ?? "", pane: "p-2" },
    ]);
    await page.goto("/");
    await expect(tabNamed(page, "second")).toBeVisible({ timeout: 20_000 });

    await tabNamed(page, "second").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Close other tabs" }).click();

    await expect.poll(savedTabNames, { timeout: 15_000 }).toEqual(["second"]);
    await expect(tabBar(page).getByRole("tab")).toHaveCount(1);
    await expect(tabNamed(page, "second")).toBeVisible();
    await expect.poll(() => stateOn("host", anchor ?? ""), { timeout: 15_000 }).not.toBe("live");
    await expect.poll(() => stateOn("host", first ?? ""), { timeout: 15_000 }).not.toBe("live");
    expect(stateOn("host", second ?? "")).toBe("live");
  });

  test("Close tabs to the right closes exactly the tabs after it, both sharing an id", async ({ page }) => {
    const [anchor, first, second] = startShells(["anchor-sh", "first-sh", "second-sh"]);
    seedTabs([
      { id: "tb-anchor", name: "anchor", terminal: anchor ?? "", pane: "p-0" },
      { id: "tb-dup", name: "first", terminal: first ?? "", pane: "p-1" },
      { id: "tb-dup", name: "second", terminal: second ?? "", pane: "p-2" },
    ]);
    await page.goto("/");
    await expect(tabNamed(page, "second")).toBeVisible({ timeout: 20_000 });

    await tabNamed(page, "anchor").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Close tabs to the right" }).click();

    await expect.poll(savedTabNames, { timeout: 15_000 }).toEqual(["anchor"]);
    await expect(tabBar(page).getByRole("tab")).toHaveCount(1);
    await expect(tabNamed(page, "anchor")).toBeVisible();
    await expect.poll(() => stateOn("host", first ?? ""), { timeout: 15_000 }).not.toBe("live");
    await expect.poll(() => stateOn("host", second ?? ""), { timeout: 15_000 }).not.toBe("live");
    expect(stateOn("host", anchor ?? "")).toBe("live");
  });
});

const { defaultBrowserType: _engine, ...PHONE } = devices["iPhone 14"];

test.describe("phone at 390x844", () => {
  test.use({ ...PHONE, viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

  test("a row's Close space closes only its own space among two sharing an id or none", async ({ page }) => {
    seedSpaces();
    await page.goto("/?v=spaces");
    await expect(page.getByRole("heading", { level: 1, name: "Spaces", exact: true })).toBeVisible({
      timeout: 20_000,
    });
    await Promise.all(
      ["twin-one", "twin-two", "none-one", "none-two"].map((name) =>
        expect(page.getByRole("button", { name: new RegExp(`^${name}\\b`) }).first()).toBeVisible({
          timeout: 20_000,
        }),
      ),
    );

    await page.getByRole("button", { name: "More for twin-two" }).click();
    await page.getByRole("menuitem", { name: "Close space\u2026" }).click();
    const ask = page.getByRole("dialog", { name: "Close space?" });
    await expect(ask).toContainText("twin-two \u2014 1 tab, 1 terminal");
    await ask.getByRole("button", { name: "Close", exact: true }).click();
    await expect(ask).toBeHidden();
    await expect.poll(savedNames).toEqual(["twin-one", "none-one", "none-two"]);
    await expect(page.getByRole("button", { name: /^twin-one\b/ }).first()).toBeVisible();

    await page.getByRole("button", { name: "More for none-two" }).click();
    await page.getByRole("menuitem", { name: "Close space\u2026" }).click();
    await expect(ask).toContainText("none-two \u2014 0 tabs, 0 terminals");
    await ask.getByRole("button", { name: "Close", exact: true }).click();
    await expect(ask).toBeHidden();
    await expect.poll(savedNames).toEqual(["twin-one", "none-one"]);
  });
});
