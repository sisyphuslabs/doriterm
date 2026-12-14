import type { Page } from "@playwright/test";
import { WAITING_ANNOUNCEMENT } from "../src/approval/waiting-keys.ts";
import { agentRow } from "./agents.ts";
import { type AskingAgent, startAskingAgent } from "./approval-agent.ts";
import { expect, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

let agent: AskingAgent;
let name: string;
let started = false;

/** Starts this test's asking agent; every test ends it, started or not by then. */
function ask(): void {
  name = `asks-${crypto.randomUUID().slice(0, 8)}`;
  agent = startAskingAgent(name);
  started = true;
}

test.afterEach(() => {
  if (started) agent.end();
  started = false;
});

const banner = (page: Page) => page.locator(`[data-approval="${agent.address}"]`);

/** The card's row for the agent's own "Yes" (`1`), and its cancel (Esc). */
const yes = (page: Page) => banner(page).locator('[data-option="1"]');
const cancel = (page: Page) => banner(page).locator("[data-cancel]");

/** The tab's "Close <name>" button can appear before the agent reports its status and gets a row (#3769). */
async function selectAskingAgent(page: Page): Promise<void> {
  const row = agentRow(page.getByRole("region", { name: "Agents", exact: true }), name, false);
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.click();
}

/** Opens the asking agent's pane and waits for its card to offer the dialog's rows. */
async function openAsking(page: Page): Promise<void> {
  await selectAskingAgent(page);
  await expect(banner(page).getByRole("region", { name: /^Claude Code / })).toBeVisible({ timeout: 15_000 });
  await expect(banner(page)).toContainText("touch probe-a.txt");
  await expect(yes(page)).toBeEnabled();
  await expect(yes(page)).toHaveText(/Yes$/);
}

test("Yes presses the agent's own key once, and the card goes as the agent moves on (#3269)", async ({ page }) => {
  ask();
  await page.goto("/");
  await openAsking(page);
  await yes(page).click();
  await expect.poll(agent.keys, { timeout: 10_000 }).toEqual(["1"]);
  await expect(page.locator(`[data-terminal="${agent.address}"]`)).toContainText("Allowed", { timeout: 10_000 });
  // The key goes first and `sent` is written a round trip after it (answerApproval), so the record is waited for.
  await expect
    .poll(agent.records, { timeout: 10_000 })
    .toMatchObject([{ answer: "allow", choice: "Yes", outcome: "sent", by: expect.stringContaining("Chrome") }]);
  await expect(banner(page)).toHaveCount(0, { timeout: 10_000 });
});

test("the agent's own No row declines, for an agent that starts asking while the page is open", async ({ page }) => {
  // Known only from events, this terminal has no status_ms on the page (hc's status event carries none).
  await page.goto("/");
  await expect(page.getByRole("contentinfo")).toContainText(/\d+ terminals?/, { timeout: 20_000 });
  ask();
  await openAsking(page);
  // Mockup P4 has no Cancel button: the dialog's own No row is the decline (#3269).
  await expect(cancel(page)).toHaveCount(0);
  await banner(page).locator('[data-option="4"]').click();
  await expect(banner(page)).toHaveCount(0, { timeout: 10_000 });
  await expect.poll(agent.keys, { timeout: 10_000 }).toEqual(["4"]);
  await expect.poll(agent.records, { timeout: 10_000 }).toMatchObject([{ answer: "deny", outcome: "sent" }]);
});

test("stale: answered in the terminal before the status caught up, so the banner sends nothing", async ({ page }) => {
  ask();
  await page.goto("/");
  await openAsking(page);
  agent.typeInTerminal("x");
  await expect.poll(agent.keys, { timeout: 10_000 }).toEqual(["x"]);
  await expect(page.locator(`[data-terminal="${agent.address}"]`)).toContainText("Answered in the terminal", {
    timeout: 10_000,
  });
  // The status still says blocked, so the card still offers Yes; the re-read before the key press finds no prompt.
  await yes(page).click();
  await expect(banner(page)).toContainText("The prompt went away.", { timeout: 10_000 });
  expect(agent.keys()).toEqual(["x"]);
  expect(agent.records()).toMatchObject([{ answer: "allow", outcome: "stale" }]);
  await banner(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(banner(page)).toHaveCount(0);
});

test("two clients racing on one prompt: exactly one answer reaches the agent, the other says where it was answered", async ({
  page,
}) => {
  ask();
  const slow = page;
  const slowLink = await routeHcSocket(slow);
  await slow.goto("/");
  await openAsking(slow);
  const fast = await page.context().newPage();
  await fast.goto("/");
  await openAsking(fast);

  // Both press Yes while the prompt is up; the slow client's claim is held on its way to the core, so the fast one
  // claims first, re-reads the screen and presses the key. Then the slow claim reaches the core and finds it taken.
  const release = slowLink.hold("doc.set");
  await yes(slow).click();
  await expect(banner(slow)).toContainText("Checking the prompt is still on screen");
  await yes(fast).click();
  await expect(banner(fast)).toHaveCount(0, { timeout: 10_000 });
  release();
  await expect(banner(slow)).toContainText("Answered on another device (", { timeout: 10_000 });

  await expect.poll(agent.keys, { timeout: 10_000 }).toEqual(["1"]);
  expect(agent.records()).toHaveLength(1);
  await fast.close();
});

test("a link that drops between the claim and the key press shows the failure, presses nothing, and Try again answers", async ({
  page,
}) => {
  ask();
  const link = await routeHcSocket(page);
  await page.goto("/");
  await openAsking(page);
  // The claim reaches the core; the re-read of the screen is held, then the link drops under it. The banner's own first
  // read already sent a terminal.read; the re-read is the next one, sent only once the claim's doc.set was answered.
  const reads = () => link.sent().filter((frame) => frame.includes('"method":"terminal.read"')).length;
  const readsBefore = reads();
  link.hold("terminal.read");
  await yes(page).click();
  await expect.poll(reads, { timeout: 10_000 }).toBeGreaterThan(readsBefore);
  expect(agent.records()).toMatchObject([{ answer: "allow", outcome: "claimed" }]);
  const sockets = link.opened();
  await link.drop(true);
  link.hold();
  await expect(banner(page)).toContainText("The answer did not go through.", { timeout: 15_000 });
  await expect(banner(page)).not.toContainText("from this device");
  expect(agent.keys()).toEqual([]);

  link.restore();
  await expect.poll(link.opened, { timeout: 20_000 }).toBeGreaterThan(sockets);
  await banner(page).getByRole("button", { name: "Try again" }).click();
  await expect(banner(page)).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(agent.keys, { timeout: 10_000 }).toEqual(["1"]);
  await expect
    .poll(agent.records, { timeout: 10_000 })
    .toMatchObject([{ answer: "allow", outcome: "sent", by: expect.stringContaining("Chrome") }]);
});

/** Notes every live region's text from the moment it is inserted, in order; returns the asking agent's pane's. */
async function announcements(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const seen = new Map<Element, string[]>();
    Reflect.set(window, "__approvalLive", seen);
    const note = () => {
      for (const region of document.querySelectorAll("[data-approval-live]")) {
        const texts = seen.get(region) ?? [];
        const text = region.textContent ?? "";
        if (texts.at(-1) !== text || texts.length === 0) texts.push(text);
        seen.set(region, texts);
      }
    };
    new MutationObserver(note).observe(document.body, { subtree: true, childList: true, characterData: true });
    note();
  });
  return () =>
    page.evaluate((address) => {
      const seen: unknown = Reflect.get(window, "__approvalLive");
      if (!(seen instanceof Map)) return [];
      const region = document.querySelector(`[data-approval-live="${address}"]`);
      const texts: unknown = region === null ? undefined : seen.get(region);
      return Array.isArray(texts) ? texts.map(String) : [];
    }, agent.address);
}

test("the prompt is announced: the pane's live region is there, empty, before the banner's text is written into it", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("contentinfo")).toContainText(/\d+ terminals?/, { timeout: 20_000 });
  const history = await announcements(page);
  ask();
  await openAsking(page);
  await expect.poll(history, { timeout: 10_000 }).toContainEqual(expect.stringContaining("Claude Code wants to run"));
  expect((await history())[0]).toBe("");
  // The keys strip, which stands in where no card comes, never showed while the card was being read (#1555).
  expect(await history()).not.toContainEqual(WAITING_ANNOUNCEMENT);
  await expect(page.locator(`[data-approval-live="${agent.address}"]`)).toHaveAttribute("aria-live", "polite");
});

test("a pane whose attach is still unanswered shows the card from the core's screen, never the keys strip over its blank grid", async ({
  page,
}) => {
  const link = await routeHcSocket(page);
  await page.goto("/");
  await expect(page.getByRole("contentinfo")).toContainText(/\d+ terminals?/, { timeout: 20_000 });
  const history = await announcements(page);
  // The first terminal can open on its own, before its row appears.
  const release = link.hold("terminal.attach");
  ask();
  await selectAskingAgent(page);
  const attaches = () => link.sent().filter((frame) => frame.includes('"method":"terminal.attach"'));
  await expect.poll(attaches).toContainEqual(expect.stringContaining(`"terminal":"${agent.address}"`));
  const grid = page.locator(`[data-terminal="${agent.address}"]`);
  await expect(banner(page)).toContainText("touch probe-a.txt", { timeout: 15_000 });
  await expect(grid).not.toContainText("touch probe-a.txt");
  expect(await history()).not.toContainEqual(WAITING_ANNOUNCEMENT);
  release();
  await expect(grid).toContainText("touch probe-a.txt");
  expect(await history()).not.toContainEqual(WAITING_ANNOUNCEMENT);
});
