import { execFileSync } from "node:child_process";
import type { Locator, Page } from "@playwright/test";
import { endAgent } from "./agents.ts";
import { coreSize } from "./core-size.ts";
import { E2E_HOST_ENV } from "./config.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { type HcSocket, routeHcSocket } from "./hc-socket.ts";
import { keyArrived } from "./key-arrived.ts";
import { hcOn } from "./machine-switch.ts";
import { openPhoneTerminal, PHONE } from "./phone-key-bar.ts";
import { rowSamplesSoFar, startRowSampler, stopRowSampler } from "./prediction-frames.ts";
import { readSavedEnv } from "./saved-env.ts";
import { tabs } from "./tab-strip.ts";

test.use({ serviceWorkers: "block" });

const opened: string[] = [];
test.afterEach(() => {
  for (const address of opened.splice(0)) endAgent("host", address);
});

/** The core's own screen of a terminal, read with hc: what the program printed, whether or not the page has it. */
function coreScreen(address: string): string {
  const { hc, env } = readSavedEnv(E2E_HOST_ENV);
  return execFileSync(hc, ["read", address], { env: { ...process.env, ...env }, encoding: "utf8" });
}

/** Call before the reconnect: the reattach hands the spec the view's history and screen as text (#2033). */
async function watchViewText(page: Page): Promise<void> {
  await page.evaluate(() => Reflect.set(window, "__dorifaceTerminalText", {}));
}

/** The view's history and screen as lines, as the reattach left them. */
async function viewLines(page: Page, address: string): Promise<string[]> {
  const text = await page.evaluate(
    (at) => (Reflect.get(window, "__dorifaceTerminalText") as Record<string, () => string>)[at]?.() ?? "",
    address,
  );
  return text.split("\n").map((line) => line.trimEnd());
}

/** Every `prefix-N` line for N in 1..last, once each and in order, among `lines`. */
function expectAllInOrder(lines: readonly string[], prefix: string, last: number): void {
  const numbers = lines.flatMap((line) => {
    const match = new RegExp(`^${prefix}-(\\d+)$`).exec(line);
    return match === null ? [] : [Number(match[1])];
  });
  expect(numbers).toEqual(Array.from({ length: last }, (_, index) => index + 1));
}

/**
 * Prints a screen's worth into the terminal, drops the link, prints `away` lines while it is down (read back from the
 * core), and brings the link back; returns once output typed after the reattach shows, so the repaint has been drawn.
 * `whileDown` runs once the page has noticed the drop.
 */
async function reconnectPrinting(
  page: Page,
  link: HcSocket,
  terminal: Locator,
  away: number,
  whileDown: () => Promise<void> = async () => undefined,
): Promise<void> {
  const address = (await terminal.getAttribute("data-terminal")) ?? "";
  await page.keyboard.type("for i in $(seq 1 200); do echo kept-$i; done");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("kept-200", { timeout: 30_000 });
  await watchViewText(page);
  await page.keyboard.type(`sleep 1; for i in $(seq 1 ${away}); do echo away-$i; done`);
  await keyArrived(link, "\r", () => page.keyboard.press("Enter"));
  await link.drop(true);
  await expect.poll(() => coreScreen(address), { timeout: 30_000 }).toContain(`away-${away}`);
  await whileDown();
  link.restore();
  await page.keyboard.type("echo back-$((1+1))");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("back-2", { timeout: 30_000 });
}

const note = (page: Page): Locator => page.locator("[data-history-gap-status]");

/**
 * hc's attach has no position to resume from (herdrdev/herdr-core#233), so a reattach reads what scrolled off the
 * core's screen while the line was down from the core's history and adds it to the view's: every line is there, in
 * order and once, and nothing is said to be missing (#2033).
 */
test("lines printed while the link was down are all in the history after the reattach, and nothing is said (#2033)", async ({
  page,
}) => {
  const link = await routeHcSocket(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const address = (await terminal.getAttribute("data-terminal")) ?? "";
  opened.push(address);
  await terminal.getByRole("textbox").focus();
  await reconnectPrinting(page, link, terminal, 400);

  const lines = await viewLines(page, address);
  expectAllInOrder(lines, "kept", 200);
  expectAllInOrder(lines, "away", 400);
  await expect(note(page)).toHaveCount(0);
});

/**
 * A terminal so new that nothing has scrolled off its screen when the link drops (#5290): the view has no history whose
 * end could be found in the core's, so its place is its screen. Prints `away` lines while the link is down.
 */
async function reconnectUnscrolled(page: Page, away: number): Promise<{ address: string; terminal: Locator }> {
  const link = await routeHcSocket(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const address = (await terminal.getAttribute("data-terminal")) ?? "";
  opened.push(address);
  hcOn("host", ["send", address, "for i in $(seq 1 5); do echo kept-$i; done"]);
  await expect(terminal).toContainText("kept-5");
  await expect(terminal.locator(".term-scrollback-row")).toHaveCount(0);
  await watchViewText(page);
  await link.drop(true);
  await expect.poll(link.refused).toBeGreaterThan(0);
  hcOn("host", ["send", address, `for i in $(seq 1 ${away}); do echo away-$i; done`]);
  await expect.poll(() => coreScreen(address), { timeout: 30_000 }).toMatch(new RegExp(`^away-${away}$`, "m"));
  link.restore();
  await expect(terminal).toContainText(`away-${away}`, { timeout: 30_000 });
  return { address, terminal };
}

test("a terminal that had not scrolled yet gets back every line printed while the link was down (#5290)", async ({
  page,
}) => {
  const { address } = await reconnectUnscrolled(page, 1_100);
  const lines = await viewLines(page, address);
  expectAllInOrder(lines, "kept", 5);
  expectAllInOrder(lines, "away", 1_100);
  await expect(note(page)).toHaveCount(0);
});

test("a terminal that had not scrolled yet says so when the core has dropped lines since (#5290)", async ({ page }) => {
  test.slow();
  const { address } = await reconnectUnscrolled(page, 7_000);
  expect(await viewLines(page, address)).not.toContain("away-1");
  await expect(note(page)).toBeVisible();
});

/** `clear` takes the history on both sides, and the core then calls every read incomplete: nothing is missing (#5290). */
test("a cleared terminal with nothing printed meanwhile says nothing after a reconnect (#5290)", async ({ page }) => {
  const link = await routeHcSocket(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const address = (await terminal.getAttribute("data-terminal")) ?? "";
  opened.push(address);
  hcOn("host", ["send", address, "for i in $(seq 1 200); do echo kept-$i; done"]);
  await expect(terminal).toContainText("kept-200");
  hcOn("host", ["send", address, String.raw`printf '\033[H\033[2J\033[3J'; echo cleared-$((1+1))`]);
  await expect(terminal).toContainText("cleared-2");
  await expect(terminal).not.toContainText("kept-");
  await link.drop(true);
  await expect.poll(link.refused).toBeGreaterThan(0);
  link.restore();
  hcOn("host", ["send", address, "echo back-$((1+1))"]);
  await expect(terminal).toContainText("back-2", { timeout: 30_000 });
  await expect(note(page)).toHaveCount(0);
});

/** A blip with nothing printed meanwhile lost nothing: the reattach adds nothing and says nothing. */
test("a blip with no output adds nothing and says nothing (#2033)", async ({ page }) => {
  const link = await routeHcSocket(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const address = (await terminal.getAttribute("data-terminal")) ?? "";
  opened.push(address);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type("for i in $(seq 1 200); do echo kept-$i; done");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("kept-200", { timeout: 30_000 });
  await watchViewText(page);
  await link.drop(true);
  link.restore();
  await page.keyboard.type("echo back-$((1+1))");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("back-2", { timeout: 30_000 });

  expectAllInOrder(await viewLines(page, address), "kept", 200);
  await expect(note(page)).toHaveCount(0);
});

/**
 * The reattach's history read is answered after its repaint was taken: output that reaches the core in between scrolls
 * the repaint's top rows into the core's history, and the read back stops where the repaint begins, so those rows show
 * once (#3655). The read is held here until that output is on the core's screen, the order a busy machine leaves to
 * chance.
 */
test("output that reaches the core between the repaint and the history read shows each line once (#3655)", async ({
  page,
}) => {
  const link = await routeHcSocket(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const address = (await terminal.getAttribute("data-terminal")) ?? "";
  opened.push(address);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type("for i in $(seq 1 200); do echo kept-$i; done");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("kept-200", { timeout: 30_000 });
  await watchViewText(page);
  const release = link.hold("terminal.read");
  await link.drop(true);
  link.restore();
  await page.keyboard.type("echo back-$((1+1))");
  await page.keyboard.press("Enter");
  await expect.poll(() => coreScreen(address), { timeout: 30_000 }).toMatch(/^back-2$/m);
  release();
  await expect(terminal).toContainText("back-2", { timeout: 30_000 });

  const lines = await viewLines(page, address);
  expectAllInOrder(lines, "kept", 200);
  expect(lines.filter((line) => line === "back-2")).toHaveLength(1);
  await expect(note(page)).toHaveCount(0);
});

test("a pane grown before reattach keeps every line and the prompt at the bottom", async ({ page }) => {
  const link = await routeHcSocket(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const address = (await terminal.getAttribute("data-terminal")) ?? "";
  opened.push(address);
  hcOn("host", ["send", address, "for i in $(seq 1 200); do echo kept-$i; done"]);
  await expect(terminal).toContainText("kept-200");
  const rows = terminal.locator(".term-row:not(.term-scrollback-row)");
  const before = await rows.count();
  await watchViewText(page);

  // The core will repaint at the size already requested. Only that repaint can bring this marker to the view.
  const release = link.hold("terminal.attach");
  const sent = link.sent().length;
  await link.drop(true);
  await expect.poll(link.refused).toBeGreaterThan(0);
  hcOn("host", ["send", address, "echo returned-$((6*7))"]);
  await expect.poll(() => coreScreen(address)).toMatch(/^returned-42$/m);
  link.restore();
  await expect.poll(() => link.sent().slice(sent).join(""), { timeout: 15_000 }).toContain('"terminal.attach"');
  await page.setViewportSize({ width: 1280, height: 1080 });
  await expect.poll(() => rows.count()).toBeGreaterThan(before);
  const grown = await rows.count();
  release();
  // A resize can take effect before the two terminal.read replies. Force that ordering as well.
  const releaseHistory = link.hold("terminal.read");
  await expect.poll(() => Number(coreSize(address).split(" ")[0])).toBe(grown);

  // The penultimate row distinguishes the old screen from the repaint. Sample after layout, before each paint.
  await startRowSampler(terminal, grown - 2, 0, "returned-42".length);
  const paintedLine = async () => (await rowSamplesSoFar(page)).at(-1)?.grid.trimEnd();
  await expect.poll(paintedLine).toBe("kept-200");
  releaseHistory();
  await expect(terminal).toContainText("returned-42");
  await expect.poll(paintedLine).toBe("returned-42");
  const frames = await stopRowSampler(page);
  expect([...new Set(frames.map((frame) => frame.gridRows))]).toEqual([grown]);
  expect([...new Set(frames.map((frame) => frame.grid.trimEnd()))]).toEqual(["kept-200", "returned-42"]);
  const lines = await viewLines(page, address);
  expect(lines.at(-2)).toBe("returned-42");
  expectAllInOrder(lines, "kept", 200);
  await expect(note(page)).toHaveCount(0);
});

test.describe("on a large screen", () => {
  test.use({ viewport: { width: 2560, height: 1440 } });

  /**
   * The reattach's catch-up waits for the repaint's end (#3655): a screen of cells each in its own colours repaints in
   * more bytes than the stream's credit window, so the repaint only arrives whole when the bytes before it are credited
   * while the catch-up waits. Lines printed meanwhile make the backfill nonempty, the case that waits (#3668 review).
   */
  test("a repaint larger than the stream's credit window still lands after a reattach with lines to add (#3655)", async ({
    page,
  }) => {
    test.slow();
    const link = await routeHcSocket(page);
    await page.goto("/");
    const terminal = await openNewTerminal(page);
    const address = (await terminal.getAttribute("data-terminal")) ?? "";
    opened.push(address);
    await terminal.getByRole("textbox").focus();
    await page.keyboard.type("for i in $(seq 1 200); do echo kept-$i; done");
    await page.keyboard.press("Enter");
    await expect(terminal).toContainText("kept-200", { timeout: 30_000 });
    await watchViewText(page);
    const paint = String.raw`awk -v r=$(($(tput lines)-1)) -v c=$(tput cols) 'BEGIN{for(y=0;y<r;y++){for(x=0;x<c;x++)printf "\033[38;2;%d;%d;%d;48;2;%d;%d;%dm#",x%256,y%256,(x*7+y)%256,(x*3)%256,(y*5)%256,(x+y)%256;printf "\033[0m\n"}}'; echo painted-$((2+1))`;
    await page.keyboard.type(`sleep 1; for i in $(seq 1 100); do echo away-$i; done; ${paint}`);
    await keyArrived(link, "\r", () => page.keyboard.press("Enter"));
    await link.drop(true);
    await expect.poll(() => coreScreen(address), { timeout: 30_000 }).toMatch(/^painted-3$/m);
    link.restore();
    await page.keyboard.type("echo back-$((1+1))");
    await page.keyboard.press("Enter");
    // Read from the view's own grid, not the DOM: a screen of cells each in its own colours is a span per cell, and a
    // DOM text match over it (and Playwright's snapshot when one fails) keeps the page too busy to draw.
    await expect.poll(async () => (await viewLines(page, address)).includes("back-2"), { timeout: 30_000 }).toBe(true);

    const lines = await viewLines(page, address);
    expectAllInOrder(lines, "kept", 200);
    expectAllInOrder(lines, "away", 100);
  });
});

/**
 * Past what the reattach reads back from the core (history-backfill.ts READ_STEPS), the view's place is not found: the
 * lines it did read are added, and only then does the status bar say output may be missing, for that terminal alone,
 * outside it, until dismissed (#2257).
 */
test("a range the reattach cannot read back is said to be missing, for that terminal only (#2033, #2257)", async ({
  page,
}) => {
  test.slow();
  const link = await routeHcSocket(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  opened.push((await terminal.getAttribute("data-terminal")) ?? "");
  await terminal.getByRole("textbox").focus();
  await reconnectPrinting(page, link, terminal, 7_000);
  await expect(note(page)).toBeVisible();
  await expect(terminal.getByRole("status")).toHaveCount(0);

  const fresh = await openNewTerminal(page);
  opened.push((await fresh.getAttribute("data-terminal")) ?? "");
  await expect(tabs(page)).toHaveCount(2);
  await expect(note(page)).toHaveCount(0);
  await tabs(page).nth(0).click();
  await expect(note(page)).toBeVisible();
  await note(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(note(page)).toHaveCount(0);
});

test.describe("on a phone", () => {
  test.use({ ...PHONE });

  /**
   * The phone says Reconnecting in its header's own line, so the terminal keeps its rows while the link is down and a
   * blip that recovers moves nothing (#2853); the lines printed meanwhile are all in the history after, and no note
   * follows (#2033).
   */
  test("the terminal keeps its rows while the link is down, and every line printed meanwhile is there after (#2033, #2853)", async ({
    page,
  }) => {
    test.slow();
    const link = await routeHcSocket(page);
    const terminal = await openPhoneTerminal(page);
    const address = (await terminal.getAttribute("data-terminal")) ?? "";
    opened.push(address);
    const before = (await terminal.boundingBox())?.height;
    await reconnectPrinting(page, link, terminal, 400, async () => {
      await expect(
        page
          .locator("header")
          .getByRole("status")
          .filter({ hasText: /Reconnecting/ }),
      ).toBeVisible({ timeout: 20_000 });
      expect((await terminal.boundingBox())?.height).toBe(before);
    });
    expectAllInOrder(await viewLines(page, address), "away", 400);
    await expect(note(page)).toHaveCount(0);
  });

  /**
   * A terminal left while its line was down and opened again later is a new view: its first attach plays its history
   * back, so nothing it shows is missing and it says nothing (#2279 review).
   */
  test("a terminal opened again after the reconnect plays its history back and says nothing is missing", async ({
    page,
  }) => {
    test.slow();
    const link = await routeHcSocket(page);
    const terminal = await openPhoneTerminal(page);
    const address = (await terminal.getAttribute("data-terminal")) ?? "";
    opened.push(address);
    await page.keyboard.type("for i in $(seq 1 200); do echo kept-$i; done");
    await page.keyboard.press("Enter");
    await expect(terminal).toContainText("kept-200", { timeout: 30_000 });
    await page.keyboard.type("sleep 1; for i in $(seq 1 400); do echo away-$i; done");
    await keyArrived(link, "\r", () => page.keyboard.press("Enter"));
    await link.drop(true);
    await expect.poll(() => coreScreen(address), { timeout: 30_000 }).toContain("away-400");
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible();
    link.restore();
    await expect(page.getByRole("status").filter({ hasText: /Reconnecting|Offline/ })).toHaveCount(0, {
      timeout: 30_000,
    });

    await page.goForward();
    const again = page.locator(`[data-terminal="${address}"]`);
    await expect(again).toContainText("away-400", { timeout: 30_000 });
    await expect(note(page)).toHaveCount(0);
  });
});
