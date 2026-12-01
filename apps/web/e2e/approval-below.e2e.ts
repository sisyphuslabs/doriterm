import type { Browser, Locator, Page } from "@playwright/test";
import { agentRow } from "./agents.ts";
import { type AskingAgent, startAskingAgent } from "./approval-agent.ts";
import { atRest } from "./at-rest.ts";
import { E2E_HOST_PORT, E2E_TOKEN } from "./config.ts";
import { coreSize, gridSize, sizesAgree } from "./core-size.ts";
import { FrameDecoder, FrameKind } from "../../../packages/protocol/src/frame.ts";
import { expect, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { keysBar, PHONE } from "./phone-key-bar.ts";

// On a phone the answer to a waiting agent sits under its output and over the key bar (Notion mockup P4, #3113, #3165),
// and showing, answering or removing it sends the host no RESIZE: a resize makes the agent redraw under the answer, which
// must still press exactly the option the person chose.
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

/** The output as it is shown: the terminal's pane, which clips a held grid above the answer. */
const output = (page: Page, address: string): Locator => page.locator(`[data-terminal="${address}"]`).locator("..");

/** How many RESIZE frames the page has sent, read from every frame it sent. */
const resizesIn = (sent: readonly string[]): number => {
  const frames = new FrameDecoder();
  return sent
    .flatMap((message) => frames.push(Uint8Array.from(message, (char) => char.charCodeAt(0))))
    .filter((frame) => frame.kind === FrameKind.Resize).length;
};

const CONNECTION = JSON.stringify({
  mode: "loopback",
  relayUrl: "",
  directUrl: "",
  hostId: "",
  loopbackUrl: `ws://127.0.0.1:${E2E_HOST_PORT}/v1/hc`,
  token: E2E_TOKEN,
});

/**
 * A desk viewing the terminal, active after the phone, as when an agent runs on the computer and the phone checks on it:
 * the desk sizes the pty (D1) and the phone draws the desk's grid, wide enough for prompts whose readers want whole lines.
 */
async function deskLeads(browser: Browser, name: string, address: string, phone: Locator): Promise<string> {
  const desk = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    screen: { width: 1280, height: 720 },
    hasTouch: false,
    isMobile: false,
    serviceWorkers: "block",
  });
  await desk.addInitScript((value) => localStorage.setItem("doriface.connection", value), CONNECTION);
  const view = await desk.newPage();
  await view.goto("/");
  await agentRow(view, name, false).click({ timeout: 20_000 });
  const shown = view.locator(`[data-terminal="${address}"]`);
  await expect(shown).toContainText("working", { timeout: 15_000 });
  await shown.getByRole("textbox").focus();
  await expect.poll(() => sizesAgree(address, shown), { timeout: 15_000 }).toBe("agree");
  const size = await gridSize(shown);
  await expect.poll(() => gridSize(phone), { timeout: 10_000 }).toBe(size);
  return coreSize(address);
}

/**
 * Opens the agent while it is still working and lets the views settle, then has it ask; `resizes` counts the RESIZE
 * frames the phone has sent since.
 */
async function openThenAsk(
  page: Page,
  scenario: "permission" | "question" | "codex" | "keys",
  answer: Locator | ((asking: AskingAgent) => Locator),
  desk?: Browser,
): Promise<{ readonly asking: AskingAgent; readonly shown: Locator; readonly resizes: () => number }> {
  const name = `below-${scenario}-${crypto.randomUUID().slice(0, 6)}`;
  agent = startAskingAgent(name, scenario, "later");
  const asking = agent;
  const socket = await routeHcSocket(page);
  await page.goto("/");
  await agentRow(page, name, false).click({ timeout: 20_000 });
  const onPhone = page.locator(`[data-terminal="${asking.address}"]`);
  await expect(onPhone).toContainText("working", { timeout: 15_000 });
  const deskSize = desk === undefined ? undefined : await deskLeads(desk, name, asking.address, onPhone);
  // The phone in use, as a person starting to type makes it, unless a desk leads: its first input sends its size (D1),
  // which is not the answer's doing.
  if (desk === undefined) await page.getByRole("button", { name: "Show keyboard", exact: true }).click();
  await expect.poll(() => sizesAgree(asking.address, onPhone), { timeout: 15_000 }).toBe("agree");
  await atRest(page);
  const before = resizesIn(socket.sent());
  asking.ask();
  const shown = typeof answer === "function" ? answer(asking) : answer;
  if (deskSize !== undefined) expect(coreSize(asking.address)).toBe(deskSize);
  await expect(shown).toBeVisible({ timeout: 15_000 });
  await atRest(page);
  return { asking, shown, resizes: () => resizesIn(socket.sent()) - before };
}

async function expectBelowOutput(page: Page, address: string, shown: Locator): Promise<void> {
  const card = await boxOf(shown);
  const out = await boxOf(output(page, address));
  const bar = await boxOf(keysBar(page));
  expect(card.y).toBeGreaterThanOrEqual(out.y + out.height - 1);
  expect(card.y + card.height).toBeLessThanOrEqual(bar.y + 1);
}

const card = (page: Page) => (asking: AskingAgent) => page.locator(`[data-approval="${asking.address}"]`);

// The phone alone sizes the pty for the permission prompt; the question and Codex's approval are read only with their
// lines whole, which a 390 px pty cuts, so a desk sizes those.
for (const fixture of [
  { scenario: "permission", option: "1", key: "1", label: "Claude Code's permission", desk: false },
  { scenario: "question", option: "2", key: "2", label: "Claude Code's question", desk: true },
  { scenario: "codex", option: "2", key: "p", label: "Codex's command approval", desk: true },
] as const) {
  test(`${fixture.label}: the card sits under the output, never resizes the pty, and presses option ${fixture.option}`, async ({
    page,
    browser,
  }) => {
    const desk = fixture.desk ? browser : undefined;
    const { asking, shown, resizes } = await openThenAsk(page, fixture.scenario, card(page), desk);
    await expectBelowOutput(page, asking.address, shown);
    expect(resizes()).toBe(0);
    const pressed = asking.keys().length;
    await shown.locator(`[data-option="${fixture.option}"]`).click();
    await expect.poll(() => asking.keys().slice(pressed), { timeout: 10_000 }).toEqual([fixture.key]);
    await expect(shown).toHaveCount(0, { timeout: 15_000 });
    await atRest(page);
    expect(resizes()).toBe(0);
  });
}

test("an omo agent waiting on keys: the strip sits under the output, never resizes the pty, and Enter reaches it", async ({
  page,
}) => {
  const strip = page.getByRole("group", { name: "Answer the waiting agent" });
  const { asking, shown, resizes } = await openThenAsk(page, "keys", strip);
  await expectBelowOutput(page, asking.address, shown);
  await expect(output(page, asking.address)).toContainText("Continue? [Y/n]");
  expect(resizes()).toBe(0);
  const pressed = asking.keys().length;
  await strip.getByRole("button", { name: "Enter" }).tap();
  await expect.poll(() => asking.keys().slice(pressed), { timeout: 10_000 }).toEqual(["\r"]);
  await expect(strip).toHaveCount(0, { timeout: 15_000 });
  await atRest(page);
  expect(resizes()).toBe(0);
});
