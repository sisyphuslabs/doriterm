// The agent panel in every state on the real surface (#3020): one state order everywhere (Needs you, Done, Working,
// Idle) on the desktop sidebar, the tablet drawer and the phone list, and a card per state on the phone.
// AGENT_PANEL_SHOTS=<dir> also writes each surface's panel, cropped, for the PR.
import { devices, type Locator, type Page } from "@playwright/test";
import { join } from "node:path";
import { endAgent, startAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { showAges } from "./sidebar-measure.ts";

const SPACE = "panel3020";
/** One agent per state, named for what it is doing, started least urgent first so feed order cannot pass the test. */
const AGENTS = [
  { name: "shell", state: "idle", section: "Idle", said: "Waiting for the next task" },
  { name: "review", state: "working", section: "Working", said: "Reviewing the relay PR" },
  { name: "tests", state: "done", section: "Done", said: "All 128 tests passed" },
  { name: "deploy", state: "blocked", section: "Needs you", said: "Approve the production deploy" },
] as const;
const ORDER = ["Needs you", "Done", "Working", "Idle"];
const SHOTS = process.env["AGENT_PANEL_SHOTS"];
const THEME = process.env["AGENT_PANEL_THEME"] === "day" ? "day" : "night";

test.use({ serviceWorkers: "block", colorScheme: THEME === "day" ? "light" : "dark" });
test.beforeEach(async ({ page }) => {
  await page.addInitScript((chosen) => {
    localStorage.setItem("doriface.appearance", JSON.stringify({ theme: chosen, custom: [] }));
  }, THEME);
  // Ages as a person sees them a while after the agents started, so the age column is drawn.
  await showAges(page);
});

let started: string[] = [];
test.beforeEach(() => {
  started = AGENTS.map((agent) => startAgent("host", agent.name, `${agent.state}:msg=${btoa(agent.said)}`, SPACE));
});
test.afterEach(() => {
  for (const address of started) endAgent("host", address);
  started = [];
});

async function sectionOrder(list: Locator): Promise<string[]> {
  const titles = await list.locator("section > header h2").allTextContents();
  return titles.filter((title) => ORDER.includes(title));
}

async function expectPlaced(list: Locator) {
  await Promise.all(
    AGENTS.map((agent) =>
      expect(
        list
          .getByRole("region", { name: agent.section, exact: true })
          .getByRole("button", { name: new RegExp(`\\b${agent.name}\\b`) })
          .first(),
      ).toBeVisible({ timeout: 20_000 }),
    ),
  );
  expect(await sectionOrder(list)).toEqual(ORDER);
}

/**
 * A phone card as its state draws it (#3061 P1): space and machine on the first line, each its own titled part (item 3);
 * Needs you said once by its group header, so its rows carry no chip and no named glyph (item 9); the others led by
 * their glyph, named by its word.
 */
async function expectCard(list: Locator, agent: (typeof AGENTS)[number]) {
  const card = list
    .locator(`[data-agent-card][data-status="${agent.state}"]`)
    .filter({ hasText: agent.name })
    .filter({ hasText: SPACE });
  await expect(card).toHaveCount(1);
  await expect(card.locator("[data-card-said]")).toHaveText(agent.said);
  await expect(card.locator(`[data-card-where][title="${SPACE}"]`)).toHaveText(SPACE);
  const box = await card.boundingBox();
  expect(box?.height ?? 0, `${agent.name}'s card is at least a 44 px target`).toBeGreaterThanOrEqual(44);
  const chip = card.getByText("Needs you", { exact: true });
  if (agent.state === "blocked") {
    await expect(chip).toHaveCount(0);
    await expect(card.getByRole("img", { name: "Needs you" })).toHaveCount(0);
    await expect(list.getByRole("region", { name: "Needs you", exact: true }).locator("header h2")).toHaveText(
      "Needs you",
    );
    return;
  }
  await expect(chip).toHaveCount(0);
  const word = { done: "Done", working: "Working", idle: "Idle" }[agent.state];
  await expect(card.getByRole("img", { name: word, exact: true })).toBeVisible();
}

async function shoot(page: Page, panel: Locator, name: string) {
  if (SHOTS === undefined) return;
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
  await panel.screenshot({ path: join(SHOTS, `${name}-${THEME}.png`), animations: "disabled" });
}

test.describe("desktop 1440", () => {
  test.use({ viewport: { width: 1440, height: 1200 }, deviceScaleFactor: 2 });

  test("the sidebar lists Needs you, Done, Working, Idle, each agent under its own state", async ({ page }) => {
    await page.goto("/");
    const agents = page.getByRole("complementary", { name: "Workspace" }).getByRole("region", { name: "Agents" });
    await expectPlaced(agents);
    await shoot(page, agents, "agent-panel-1440");
  });
});

test.describe("tablet 820", () => {
  test.use({ viewport: { width: 820, height: 1180 }, hasTouch: true, deviceScaleFactor: 2 });

  test("the drawer's agents list keeps the same order and rows", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Show sidebar" }).click();
    const drawer = page.locator("[data-sidebar-drawer]");
    const agents = drawer.getByRole("region", { name: "Agents" });
    await expectPlaced(agents);
    await expect(agents.locator("[data-agent-card]")).toHaveCount(0);
    await shoot(page, agents, "agent-panel-820");
  });
});

test.describe("phone 390", () => {
  const { defaultBrowserType: _browser, ...phone } = devices["iPhone 14"];
  // The iPhone 14's width with room for every card, so the capture shows the whole list.
  test.use({ ...phone, viewport: { width: phone.viewport.width, height: 1000 } });

  test("a card per state: Needs you said by its header, the others led by their glyph", async ({ page }) => {
    await page.goto("/");
    const list = page.getByRole("region", { name: "Agents" });
    await expectPlaced(list);
    await Promise.all(AGENTS.map((agent) => expectCard(list, agent)));
    await expect(list.locator("[data-agent-card] [data-card-lines]").first()).toBeVisible();
    await expect(page.getByRole("searchbox", { name: "Jump to a terminal" })).toHaveAttribute(
      "placeholder",
      "Jump to a terminal…",
    );
    await shoot(page, page.locator("main"), "agent-panel-390");
    await list.locator("[data-agent-card]").filter({ hasText: "deploy" }).filter({ hasText: SPACE }).click();
    await expect(page.getByRole("button", { name: "Back to agents" })).toBeVisible({ timeout: 15_000 });
  });

  test("the jump field searches the list in place: no sheet, no new page, Escape clears", async ({ page, context }) => {
    await page.goto("/");
    const list = page.getByRole("region", { name: "Agents" });
    await expectPlaced(list);
    const pages = context.pages().length;
    const field = page.getByRole("searchbox", { name: "Jump to a terminal" });
    await field.click();
    await expect(field).toBeFocused();
    // iOS zooms the page on focusing a field whose text is under 16 px.
    expect(await field.evaluate((input) => Number.parseFloat(getComputedStyle(input).fontSize))).toBeGreaterThanOrEqual(
      16,
    );
    await field.fill("deploy");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(context.pages()).toHaveLength(pages);
    const cards = list.locator("[data-agent-card]");
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText("deploy");
    await field.fill("zzznomatch");
    await expect(list.getByRole("status")).toHaveText(/No terminals match/u);
    await field.press("Escape");
    await expect(field).toHaveValue("");
    await expect(cards).toHaveCount(AGENTS.length);
    await page.getByRole("button", { name: "Command palette" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });
});
