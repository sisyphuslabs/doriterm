// Phone navigation (#3459 A3): opening a terminal from the Agents list, a space's tab and the header's New tab, going
// Back by button and by the edge swipe, and opening the command palette from the list's jump field. Each action is
// measured from the tap until the screen it brings is at rest.
import type { Page } from "@playwright/test";
import { atRest } from "../e2e/at-rest.ts";
import { endOwnTerminals } from "../e2e/own-terminals.ts";
import { swipe } from "../e2e/touch-swipe.ts";
import { measure } from "./measure.ts";
import { expect, test } from "./phone-test.ts";
import { agentCard, seedPhone } from "./seed.ts";

endOwnTerminals();

const agentsHeading = (page: Page) => page.getByRole("heading", { name: "Agents" });
const shownTerminal = (page: Page) => page.locator("[data-terminal]").first();

async function onAgents(page: Page): Promise<void> {
  await page.goto("/");
  await expect(agentCard(page, 0)).toBeVisible({ timeout: 30_000 });
  await atRest(page);
}

async function openAgent(page: Page): Promise<void> {
  await agentCard(page, 0).click();
  await expect(shownTerminal(page)).toBeVisible({ timeout: 20_000 });
  await atRest(page);
}

async function backToAgents(page: Page, by: () => Promise<void>): Promise<void> {
  await by();
  await expect(agentsHeading(page)).toBeVisible();
  await atRest(page);
}

test("agent-open", async ({ page }) => {
  seedPhone();
  await onAgents(page);
  await measure(page, "agent-open", () => openAgent(page));
});

test("agent-back", async ({ page }) => {
  seedPhone();
  await onAgents(page);
  await openAgent(page);
  const back = page.getByRole("banner").getByRole("button", { name: /^Back/ });
  await measure(page, "agent-back", () => backToAgents(page, () => back.click()));
});

test("edge-swipe-back", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "the swipe is sent as CDP touch events, which only Chromium takes");
  seedPhone();
  await onAgents(page);
  await openAgent(page);
  await measure(page, "edge-swipe-back", () => backToAgents(page, () => swipe(page, 4, 300, 600)));
});

test("space-tab-open", async ({ page }) => {
  const seeded = seedPhone({ streaming: true });
  await page.goto("/?v=spaces");
  await page
    .getByRole("main")
    .getByRole("button", { name: /^website\b/ })
    .first()
    .click();
  const tabs = page.getByRole("region", { name: "Tabs" });
  await expect(tabs.getByRole("button").first()).toBeVisible({ timeout: 30_000 });
  await atRest(page);
  // The tab of agent-04, whose program streams output the whole time: opening it mounts a live terminal, as #3459's did.
  const streaming = seeded.tabs["website"]?.[1] ?? "";
  await measure(page, "space-tab-open", async () => {
    // A row reads its name, then its pane count with no space between ("agent-041 pane").
    await tabs
      .getByRole("button")
      .filter({ hasText: /^agent-04\d+ panes?/ })
      .first()
      .click();
    await expect(page.locator(`[data-terminal="${streaming}"]`)).toBeVisible({ timeout: 20_000 });
    await atRest(page);
  });
});

test("terminal-open", async ({ page }) => {
  await page.goto("/");
  await expect(agentsHeading(page)).toBeVisible({ timeout: 30_000 });
  await atRest(page);
  await measure(page, "terminal-open", async () => {
    await page.getByRole("banner").getByRole("button", { name: "New tab" }).click();
    await expect(shownTerminal(page)).toContainText("$", { timeout: 20_000 });
    await atRest(page);
  });
});

test("jump-open", async ({ page }) => {
  seedPhone();
  await onAgents(page);
  await measure(page, "jump-open", async () => {
    await page.getByRole("button", { name: "Command palette" }).click();
    await expect(page.getByRole("dialog", { name: "Command palette" })).toBeVisible();
    await atRest(page);
  });
});
