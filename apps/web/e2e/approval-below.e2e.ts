import type { Locator, Page } from "@playwright/test";
import { agentRow } from "./agents.ts";
import { type AskingAgent, startAskingAgent } from "./approval-agent.ts";
import { atRest } from "./at-rest.ts";
import { expect, test } from "./fixtures.ts";
import { keysBar, PHONE } from "./phone-key-bar.ts";

// On a phone the answer to a waiting agent sits under its output and over the key bar (Notion mockup P4, #3113, #3165),
// and showing or answering it never resizes the pty: a resize makes the agent redraw, and the answer must still press
// exactly the option the person chose.
test.use({ ...PHONE, serviceWorkers: "block" });

let agent: AskingAgent | undefined;
test.afterEach(() => {
  agent?.end();
  agent = undefined;
});

const boxOf = async (locator: Locator) => {
  const found = await locator.boundingBox();
  if (found === null) throw new Error("not laid out");
  return found;
};

/** The output as it is shown: the frame that clips a held grid, or the terminal itself where there is none. */
const output = (page: Page, address: string): Locator =>
  page
    .locator(`[data-terminal-frame="${address}"]`)
    .or(page.locator(`[data-terminal="${address}"]`))
    .first();

/** Opens the agent while it is still working, lets the view settle, then has it ask; returns the pty sizes seen so far. */
async function openThenAsk(
  page: Page,
  scenario: "permission" | "question" | "codex" | "keys",
  answer: Locator | ((asking: AskingAgent) => Locator),
): Promise<{ readonly asking: AskingAgent; readonly shown: Locator; readonly before: readonly string[] }> {
  const name = `below-${scenario}-${crypto.randomUUID().slice(0, 6)}`;
  agent = startAskingAgent(name, scenario, "later");
  const asking = agent;
  await page.goto("/");
  await agentRow(page, name, false).click({ timeout: 20_000 });
  await expect(page.locator(`[data-terminal="${asking.address}"]`)).toContainText("working", { timeout: 15_000 });
  await atRest(page);
  const before = asking.winches();
  asking.typeInTerminal("g");
  const shown = typeof answer === "function" ? answer(asking) : answer;
  await expect(shown).toBeVisible({ timeout: 15_000 });
  await atRest(page);
  return { asking, shown, before };
}

async function expectBelowOutput(page: Page, address: string, shown: Locator): Promise<void> {
  const card = await boxOf(shown);
  const out = await boxOf(output(page, address));
  const bar = await boxOf(keysBar(page));
  expect(card.y).toBeGreaterThanOrEqual(out.y + out.height - 1);
  expect(card.y + card.height).toBeLessThanOrEqual(bar.y + 1);
}

const card = (page: Page) => (asking: AskingAgent) => page.locator(`[data-approval="${asking.address}"]`);

for (const fixture of [
  { scenario: "permission", option: "1", key: "1", label: "Claude Code's permission" },
  { scenario: "question", option: "2", key: "2", label: "Claude Code's question" },
  { scenario: "codex", option: "2", key: "2", label: "Codex's command approval" },
] as const) {
  test(`${fixture.label}: the card sits under the output, never resizes the pty, and presses option ${fixture.option}`, async ({
    page,
  }) => {
    const { asking, shown, before } = await openThenAsk(page, fixture.scenario, card(page));
    await expectBelowOutput(page, asking.address, shown);
    expect(asking.winches()).toEqual(before);
    const pressed = asking.keys().length;
    await shown.locator(`[data-option="${fixture.option}"]`).click();
    await expect.poll(() => asking.keys().slice(pressed), { timeout: 10_000 }).toEqual([fixture.key]);
    await expect(shown).toHaveCount(0, { timeout: 15_000 });
    await atRest(page);
    expect(asking.winches()).toEqual(before);
  });
}

test("an omo agent waiting on keys: the strip sits under the output, never resizes the pty, and Enter reaches it", async ({
  page,
}) => {
  const strip = page.getByRole("group", { name: "Answer the waiting agent" });
  const { asking, shown, before } = await openThenAsk(page, "keys", strip);
  await expectBelowOutput(page, asking.address, shown);
  await expect(output(page, asking.address)).toContainText("Continue? [Y/n]");
  expect(asking.winches()).toEqual(before);
  const pressed = asking.keys().length;
  await strip.getByRole("button", { name: "Enter" }).tap();
  await expect.poll(() => asking.keys().slice(pressed), { timeout: 10_000 }).toEqual(["\r"]);
  await expect(strip).toHaveCount(0, { timeout: 15_000 });
  await atRest(page);
  expect(asking.winches()).toEqual(before);
});
