// What the answer-below specs share (#3165, #3184): an agent opened while it works and asking once the view settled,
// the RESIZE frames the page sends from then on, and where the answer sits against the output and the key bar.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Browser, type Locator, type Page, type TestInfo } from "@playwright/test";
import { FrameKind } from "../../../packages/protocol/src/frame.ts";
import { agentRow, endAgent } from "./agents.ts";
import { type AskingAgent, startAskingAgent } from "./approval-agent.ts";
import { atRest } from "./at-rest.ts";
import { E2E_HOST_PORT, E2E_TOKEN } from "./config.ts";
import { coreSize, gridSize, sizesAgree } from "./core-size.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { keysBar } from "./phone-key-bar.ts";
import { hcOn } from "./machine-switch.ts";

export type Scenario = "permission" | "question" | "codex" | "keys";

let agent: { readonly end: () => void } | undefined;

/** Ends the agent the last test started; call after each test. */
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
 * frames the page has sent since.
 */
export async function openThenAsk(
  page: Page,
  scenario: Scenario,
  answer: Locator | ((asking: AskingAgent) => Locator),
  desk?: Browser,
): Promise<{ readonly asking: AskingAgent; readonly shown: Locator; readonly resizes: () => number }> {
  const name = `below-${scenario}-${crypto.randomUUID().slice(0, 6)}`;
  const asking = startAskingAgent(name, scenario, "later");
  agent = asking;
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

/** An OSC 7501 status report, as an agent writes it. */
const osc = (fields: string): string => `printf '\\033]7501;${fields}\\033\\\\'`;

/**
 * What a scrolled agent does next: `ask` blocks on `Continue? [Y/n] ` with the cursor after it, and the n-th `work`
 * reports working again and prints 30 lines, `out-<n>-01`..`out-<n>-30`. It prints nothing while it asks: output after
 * a blocked report leaves the agent shown as working, with no answer up.
 */
type Step = "ask" | "work";

interface ScrolledAgent {
  readonly name: string;
  readonly address: string;
  readonly step: (next: Step) => void;
  readonly end: () => void;
}

/**
 * An omo agent with 120 lines of history, more than a screen holds, taking its steps from a fifo. Asking, it draws
 * `footer` rows (`FOOTER-1`...) under its prompt and moves the cursor back up to the prompt, as Claude Code's input box
 * and status line do. The agent holds the fifo open for reading and writing from its start, so a step written while it
 * still prints the last one waits in the fifo instead of blocking the test's synchronous write until the agent reads
 * again, and the agent never reads an end of file between steps.
 */
function startScrolledAgent(footer: readonly string[]): ScrolledAgent {
  const dir = mkdtempSync(join(tmpdir(), "df-scrolled-"));
  const fifo = join(dir, "steps");
  execFileSync("mkfifo", [fifo]);
  const below = footer.length === 0 ? "" : `\\r\\n${footer.join("\\r\\n")}\\033[${footer.length}A\\033[17G`;
  const script = [
    osc("state=working:app=demo-agent"),
    `i=1; while [ $i -le 120 ]; do printf 'line-%03d\\n' $i; i=$((i+1)); done; n=0`,
    `exec 3<> ${fifo}`,
    "while read -r step <&3; do case $step in" +
      ` ask) ${osc("state=blocked:kind=permission:app=demo-agent")}; printf 'Continue? [Y/n] ${below}';;` +
      ` work) ${osc("state=working:app=demo-agent")}; n=$((n+1));` +
      ` i=1; while [ $i -le 30 ]; do printf '\\r\\nout-%d-%02d' $n $i; i=$((i+1)); done;;` +
      " esac; done",
  ].join("; ");
  const name = `scrolled-${footer.length}-${crypto.randomUUID().slice(0, 6)}`;
  const started: unknown = JSON.parse(hcOn("host", ["run", "--bg", "--name", name, "--", "sh", "-c", script]));
  if (typeof started !== "object" || started === null || !("address" in started)) throw new Error("no address");
  const address = String(started.address);
  return {
    name,
    address,
    step: (next) => writeFileSync(fifo, `${next}\n`),
    end: () => {
      endAgent("host", address);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const strip = (page: Page): Locator => page.getByRole("group", { name: "Answer the waiting agent" });

/** How far the view is from the end of its scrollback, in px: wterm follows output while it is under 5. */
const fromEnd = (view: Locator): Promise<number> =>
  view.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight);

/** Starts a scrolled agent and opens it, sized and resting at the end of its history; returns its view. */
async function openScrolled(
  page: Page,
  footer: readonly string[],
): Promise<{ scrolled: ScrolledAgent; view: Locator }> {
  const scrolled = startScrolledAgent(footer);
  agent = scrolled;
  await page.goto("/");
  await agentRow(page, scrolled.name, false).click({ timeout: 20_000 });
  const view = page.locator(`[data-terminal="${scrolled.address}"]`);
  await expect(view).toContainText("line-120", { timeout: 15_000 });
  // A touch view sizes the pty once it is in use, as in openThenAsk.
  const raise = page.getByRole("button", { name: "Show keyboard", exact: true });
  if (await raise.isVisible()) await raise.click();
  await expect.poll(() => sizesAgree(scrolled.address, view), { timeout: 15_000 }).toBe("agree");
  await atRest(page);
  await expect.poll(() => fromEnd(view)).toBeLessThan(5);
  return { scrolled, view };
}

/** The live row reading `text` lies inside the pane that clips the view above the answer. */
async function expectRowShown(view: Locator, text: string): Promise<void> {
  const at = await view.evaluate((element, wanted) => {
    const rows = [...element.querySelectorAll(".term-row:not(.term-scrollback-row)")];
    const row = rows.find((each) => each.textContent?.trim() === wanted);
    const clip = element.parentElement?.getBoundingClientRect();
    if (row === undefined || clip === undefined) throw new Error(`no row reads ${wanted}`);
    const box = row.getBoundingClientRect();
    return { top: box.top, bottom: box.bottom, clipTop: clip.top, clipBottom: clip.bottom };
  }, text);
  expect(at.top, `${text}'s top against the pane's`).toBeGreaterThanOrEqual(at.clipTop - 1);
  expect(at.bottom, `${text}'s bottom against the pane's`).toBeLessThanOrEqual(at.clipBottom + 1);
}

/**
 * With history above the screen and the view at its end, the answer appearing leaves the view at the end (setting
 * `flex: none` before a height once laid the scroller out at its content height, which clamped it to the top), and the
 * view follows what the agent prints once it goes (a view moved off the end stops following).
 */
export async function expectHeldViewAtEnd(page: Page): Promise<void> {
  const { scrolled, view } = await openScrolled(page, []);
  scrolled.step("ask");
  await expect(strip(page)).toBeVisible({ timeout: 15_000 });
  await expect(view).toContainText("Continue? [Y/n]");
  await expect.poll(() => fromEnd(view), { message: "at the end with the answer up" }).toBeLessThan(5);
  scrolled.step("work");
  await expect(strip(page)).toHaveCount(0, { timeout: 15_000 });
  await expect(view).toContainText("out-1-30");
  await expect.poll(() => fromEnd(view), { message: "following output once the answer went" }).toBeLessThan(5);
  await atRest(page);
  await expectRowShown(view, "out-1-30");
}

/**
 * The rows an agent draws under its cursor (Claude Code's input box border and status line) stay above the answer, not
 * only the cursor's row; the shot of the screen is saved as `footer-rows.png`. Returns the view.
 */
export async function expectFooterRowsShown(page: Page, info: TestInfo): Promise<Locator> {
  const { scrolled, view } = await openScrolled(page, ["FOOTER-1", "FOOTER-2"]);
  scrolled.step("ask");
  await expect(strip(page)).toBeVisible({ timeout: 15_000 });
  await expect(view).toContainText("FOOTER-2");
  await atRest(page);
  expect.soft(await fromEnd(view), "at the end with the answer up").toBeLessThan(5);
  // Back at the end, as a reader would scroll after a jump, so the rows are judged where they rest.
  await view.evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
  await expect.poll(() => fromEnd(view)).toBeLessThan(5);
  await atRest(page);
  const shot = info.outputPath("footer-rows.png");
  await page.screenshot({ path: shot, animations: "disabled" });
  await info.attach("footer-rows", { path: shot, contentType: "image/png" });
  await expectRowShown(view, "Continue? [Y/n]");
  await expectRowShown(view, "FOOTER-1");
  await expectRowShown(view, "FOOTER-2");
  return view;
}

/** A row of spaces on a coloured background, as an agent paints a bar: no glyph, only a background. */
const PAINTED = `\\033[44m${" ".repeat(24)}\\033[0m`;

/**
 * A row the agent paints with a background and no glyph (a coloured bar under its prompt) stays above the answer as a
 * row of text does, and the blank row in the terminal's own colours under it is not kept in view: the answer covers it.
 */
export async function expectPaintedFooterShown(page: Page): Promise<void> {
  const { scrolled, view } = await openScrolled(page, ["FOOTER-1", PAINTED, ""]);
  scrolled.step("ask");
  await expect(strip(page)).toBeVisible({ timeout: 15_000 });
  await expect(view).toContainText("FOOTER-1");
  await atRest(page);
  await view.evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
  await expect.poll(() => fromEnd(view)).toBeLessThan(5);
  await atRest(page);
  const at = await view.evaluate((element) => {
    const rows = [...element.querySelectorAll(".term-row:not(.term-scrollback-row)")];
    const index = rows.findIndex((row) => row.textContent?.trim() === "FOOTER-1");
    const painted = rows[index + 1];
    const clip = element.parentElement?.getBoundingClientRect();
    if (index < 0 || painted === undefined || clip === undefined) throw new Error("no painted row under FOOTER-1");
    const box = painted.getBoundingClientRect();
    return { top: box.top, bottom: box.bottom, height: box.height, clipTop: clip.top, clipBottom: clip.bottom };
  });
  expect(at.top, "the painted row's top against the pane's").toBeGreaterThanOrEqual(at.clipTop - 1);
  expect(at.bottom, "the painted row above the answer").toBeLessThanOrEqual(at.clipBottom + 1);
  expect(at.clipBottom - at.bottom, "the blank row under it is left under the answer").toBeLessThan(at.height / 2);
}

/**
 * Shown and removed 50 times, 30 lines of output coming with each removal, the answer leaves the view at the end every
 * time.
 */
export async function expectAtEndAcrossToggles(page: Page): Promise<void> {
  const { scrolled, view } = await openScrolled(page, []);
  for (let toggle = 1; toggle <= 50; toggle += 1) {
    scrolled.step("ask");
    // oxlint-disable-next-line no-await-in-loop -- each toggle waits for the answer the last step put up
    await expect(strip(page)).toBeVisible({ timeout: 15_000 });
    // oxlint-disable-next-line no-await-in-loop -- read once this toggle's answer is up
    await expect.poll(() => fromEnd(view), { message: `at the end, answer ${toggle} up` }).toBeLessThan(5);
    scrolled.step("work");
    // oxlint-disable-next-line no-await-in-loop -- each toggle waits for the answer to go
    await expect(strip(page)).toHaveCount(0, { timeout: 15_000 });
    // oxlint-disable-next-line no-await-in-loop -- each toggle waits for its own output
    await expect(view).toContainText(`out-${toggle}-30`);
    // oxlint-disable-next-line no-await-in-loop -- read once this toggle's answer is gone
    await expect.poll(() => fromEnd(view), { message: `at the end, answer ${toggle} gone` }).toBeLessThan(5);
  }
}
