import type { CDPSession, Locator, Page } from "@playwright/test";
import { atRest } from "./at-rest.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

// Idle means idle (#3459 S4, budgets B14 and B15): a focused terminal whose program prints nothing, its cursor
// blinking, runs no animation-frame callback, recalculates no style and lays nothing out on the main thread (the blink
// is a compositor animation), and a hidden page asks its host for nothing. Counts, not timings, so a loaded runner
// cannot pass or fail it by luck; the main thread's busy share is attached for the record.

/** How long the page is left alone; the blink changes phase twice a second, so this spans six phases. */
const WINDOW_MS = 3_000;

/** Counts animation-frame callbacks the page runs, from before any of its scripts. */
async function countFrames(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const counted = { frames: 0 };
    Reflect.set(window, "idleFrames", counted);
    const request = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) =>
      request((at) => {
        counted.frames += 1;
        callback(at);
      });
  });
}

const framesSoFar = (page: Page): Promise<number> =>
  page.evaluate(() => Number(Reflect.get(Reflect.get(window, "idleFrames") as object, "frames")));

async function metrics(cdp: CDPSession): Promise<Readonly<Record<string, number>>> {
  const { metrics: list } = await cdp.send("Performance.getMetrics");
  return Object.fromEntries(list.map((metric) => [metric.name, metric.value]));
}

/** A focused terminal with its prompt up and the page at rest, and the page's CDP session with metrics on. */
async function quietTerminal(page: Page): Promise<{ terminal: Locator; cdp: CDPSession }> {
  await countFrames(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await expect(terminal).toHaveClass(/\bfocused\b/);
  await atRest(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  return { terminal, cdp };
}

test("an idle focused terminal runs no frame callback, style recalculation or layout while its cursor blinks", async ({
  page,
}, testInfo) => {
  const { terminal, cdp } = await quietTerminal(page);
  const frames = await framesSoFar(page);
  const before = await metrics(cdp);
  await page.waitForTimeout(WINDOW_MS);
  const after = await metrics(cdp);
  const ran = (await framesSoFar(page)) - frames;
  const busy =
    ((after["TaskDuration"] ?? 0) - (before["TaskDuration"] ?? 0)) /
    ((after["Timestamp"] ?? 0) - (before["Timestamp"] ?? 0));
  testInfo.annotations.push({ type: "idle busy", description: `${(busy * 100).toFixed(2)}% of ${WINDOW_MS} ms` });
  expect({
    frames: ran,
    styleRecalcs: (after["RecalcStyleCount"] ?? 0) - (before["RecalcStyleCount"] ?? 0),
    layouts: (after["LayoutCount"] ?? 0) - (before["LayoutCount"] ?? 0),
  }).toEqual({ frames: 0, styleRecalcs: 0, layouts: 0 });
  // The cursor blinked all the while, on the compositor.
  await expect(terminal.locator(".term-cursor-blink")).toHaveCount(1);
});

test("a hidden page sends its host nothing while it is hidden", async ({ page }) => {
  const { cdp } = await quietTerminal(page);
  await cdp.send("Network.enable");
  const sent: string[] = [];
  cdp.on("Network.webSocketFrameSent", (event) => sent.push(event.response.payloadData.slice(0, 80)));
  // Headless Chromium never reports a page hidden, so the page is told it is, as a switched-away tab is.
  await page.evaluate(() => {
    Object.defineProperty(Document.prototype, "visibilityState", { get: () => "hidden", configurable: true });
    Object.defineProperty(Document.prototype, "hidden", { get: () => true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  // Longer than every periodic read the page makes while it is shown (git facts every 5 s).
  await page.waitForTimeout(2 * WINDOW_MS);
  expect(sent).toEqual([]);
});
