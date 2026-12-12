// What the answer-below specs share (#3165, #3184): an agent opened while it works and asking once the view settled,
// the RESIZE frames the page sends from then on, and where the answer sits against the output and the key bar.
import { expect, type Browser, type Locator, type Page } from "@playwright/test";
import { FrameKind } from "../../../packages/protocol/src/frame.ts";
import { agentRow } from "./agents.ts";
import { type AskingAgent, startAskingAgent } from "./approval-agent.ts";
import { atRest } from "./at-rest.ts";
import { E2E_HOST_PORT, E2E_TOKEN } from "./config.ts";
import { coreSize, gridSize, sizesAgree } from "./core-size.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { keysBar } from "./phone-key-bar.ts";

export type Scenario = "permission" | "question" | "codex" | "keys";

let agent: AskingAgent | undefined;

/** Ends the agent the last openThenAsk started; call after each test. */
export function endAsking(): void {
  agent?.end();
  agent = undefined;
}

const boxOf = async (locator: Locator) => {
  const found = await locator.boundingBox();
  if (found === null) throw new Error("not laid out");
  return found;
};

/** The output as it is shown: the terminal's pane, which clips a held grid above the answer. */
export const output = (page: Page, address: string): Locator =>
  page.locator(`[data-terminal="${address}"]`).locator("..");

export const card = (page: Page) => (asking: AskingAgent) => page.locator(`[data-approval="${asking.address}"]`);

/** How many RESIZE frames the page has sent: a frame's kind is its fifth byte. */
const resizesIn = (frames: readonly Buffer[]): number => frames.filter((frame) => frame[4] === FrameKind.Resize).length;

const CONNECTION = JSON.stringify({
  mode: "loopback",
  relayUrl: "",
  directUrl: "",
  hostId: "",
  loopbackUrl: `ws://127.0.0.1:${E2E_HOST_PORT}/v1/hc`,
  token: E2E_TOKEN,
});

/**
 * Waits until the terminal's own face has loaded, so its grid is fitted to the cells it keeps (#3354). The face swaps in
 * (font-display: swap): on a slow runner the view first fits the fallback monospace (36 columns on a phone, not 37), the
 * core takes that size and the views agree; when the face arrives the app refits on `loadingdone` and, leading the pty,
 * sends the new size. Request the face even if the page has not started loading it yet. FontFaceSet.ready settles
 * after layout and the loadingdone handlers, including useTerminalFont's refit.
 */
export const faceLoaded = (terminal: Locator): Promise<void> =>
  terminal.evaluate(async (element) => {
    const style = getComputedStyle(element);
    const font = `${style.fontSize} ${style.fontFamily}`;
    const faces = await document.fonts.load(font, "W").catch((cause: unknown) => {
      throw new Error(`Could not load the terminal face for W in ${font}`, { cause });
    });
    if (faces.length === 0) throw new Error(`No terminal face covers W in ${font}`);
    await document.fonts.ready;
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
  await faceLoaded(shown);
  await expect.poll(() => sizesAgree(address, shown), { timeout: 15_000 }).toBe("agree");
  const size = await gridSize(shown);
  await expect.poll(() => gridSize(phone), { timeout: 10_000 }).toBe(size);
  return coreSize(address);
}

/**
 * Opens the agent while it is still working and lets the views settle, then has it ask; `resizes` counts the RESIZE
 * frames the page has sent since.
 */
export async function openThenAsk(
  page: Page,
  scenario: Scenario,
  answer: Locator | ((asking: AskingAgent) => Locator),
  desk?: Browser,
): Promise<{ readonly asking: AskingAgent; readonly shown: Locator; readonly resizes: () => number }> {
  const name = `below-${scenario}-${crypto.randomUUID().slice(0, 6)}`;
  agent = startAskingAgent(name, scenario, "later");
  const asking = agent;
  const socket = await routeHcSocket(page);
  await page.goto("/");
  await agentRow(page, name, false).click({ timeout: 20_000 });
  const view = page.locator(`[data-terminal="${asking.address}"]`);
  await expect(view).toContainText("working", { timeout: 15_000 });
  const deskSize = desk === undefined ? undefined : await deskLeads(desk, name, asking.address, view);
  // A touch view in use, as a person starting to type makes it, unless a desk leads: its first input sends its size
  // (D1), which is not the answer's doing. A view with a mouse sizes the pty as it attaches.
  const raise = page.getByRole("button", { name: "Show keyboard", exact: true });
  if (desk === undefined && (await raise.isVisible())) await raise.click();
  await faceLoaded(view);
  await expect.poll(() => sizesAgree(asking.address, view), { timeout: 15_000 }).toBe("agree");
  await atRest(page);
  const before = resizesIn(socket.sentFrames());
  asking.ask();
  const shown = typeof answer === "function" ? answer(asking) : answer;
  if (deskSize !== undefined) expect(coreSize(asking.address)).toBe(deskSize);
  await expect(shown).toBeVisible({ timeout: 15_000 });
  await atRest(page);
  return { asking, shown, resizes: () => resizesIn(socket.sentFrames()) - before };
}

/** The answer sits under the output's visible rows, and over the key bar where there is one, else in the window. */
export async function expectBelowOutput(page: Page, address: string, shown: Locator): Promise<void> {
  const answer = await boxOf(shown);
  const out = await boxOf(output(page, address));
  expect(answer.y).toBeGreaterThanOrEqual(out.y + out.height - 1);
  const bar = keysBar(page);
  const floor = (await bar.isVisible()) ? (await boxOf(bar)).y : (page.viewportSize()?.height ?? 0);
  expect(answer.y + answer.height).toBeLessThanOrEqual(floor + 1);
}

/**
 * The card as mockup P4 draws it: a Needs you pill, the agent's question as its title, and one numbered row per option,
 * every row laid out inside the card's visible box (it grows before it scrolls).
 */
export async function expectP4Card(shown: Locator, question: RegExp, options: readonly string[]): Promise<void> {
  await expect(shown.locator("[data-slot=badge]")).toHaveText(/Needs you/);
  await expect(shown.getByRole("heading", { name: question })).toBeVisible();
  const box = await boxOf(shown);
  const rows = options.map((id) => shown.locator(`[data-option="${id}"]`));
  await Promise.all(
    rows.map((row, index) => expect(row.locator("[data-option-number]")).toHaveText(options[index] ?? "")),
  );
  for (const at of await Promise.all(rows.map(boxOf))) {
    expect(at.y).toBeGreaterThanOrEqual(box.y - 1);
    expect(at.y + at.height).toBeLessThanOrEqual(box.y + box.height + 1);
  }
}
