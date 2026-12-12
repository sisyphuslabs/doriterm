import type { Browser, CDPSession, Locator, Page } from "@playwright/test";
import { atRest } from "./at-rest.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { drawWithWebgl } from "./preedit-ink.ts";

test.use({ serviceWorkers: "block" });

// Idle means idle (#3459 S4, budgets B14 and B15): a focused terminal whose program prints nothing, its cursor
// blinking, runs no animation-frame callback, lays nothing out, paints nothing and draws no WebGL frame (the blink is a
// compositor animation), on either renderer; and a hidden page asks its host for nothing. Counts, not timings, so a
// loaded runner cannot pass or fail it by luck; the main thread's busy share is attached for the record. Style
// recalculations are not counted: Chromium syncs a running compositor animation's state on the main thread a few
// times a second (two elements, nothing painted), as often as the old blink recalculated the page.

/** How long the page is left alone; the blink changes phase twice a second, so this spans six phases. */
const WINDOW_MS = 3_000;

/** Counts animation-frame callbacks and WebGL draw calls the page makes, from before any of its scripts. */
async function countWork(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const counted = { frames: 0, draws: 0 };
    Reflect.set(window, "idleWork", counted);
    const request = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) =>
      request((at) => {
        counted.frames += 1;
        callback(at);
      });
    const gl = WebGL2RenderingContext.prototype;
    for (const name of ["drawArrays", "drawArraysInstanced", "drawElements", "drawElementsInstanced"] as const) {
      const own = gl[name];
      Object.defineProperty(gl, name, {
        configurable: true,
        value(this: WebGL2RenderingContext, ...args: unknown[]) {
          counted.draws += 1;
          return Reflect.apply(own, this, args);
        },
      });
    }
  });
}

const workSoFar = (page: Page): Promise<{ frames: number; draws: number }> =>
  page.evaluate(() => ({ ...(Reflect.get(window, "idleWork") as { frames: number; draws: number }) }));

/** The paints the page's main thread ran while `idle` waited, from a Chromium trace of just that time. */
async function paintsDuring(browser: Browser, page: Page, idle: () => Promise<void>): Promise<number> {
  await browser.startTracing(page, { categories: ["devtools.timeline"] });
  await idle();
  const trace = JSON.parse((await browser.stopTracing()).toString("utf8")) as {
    traceEvents: readonly { name: string; ph: string; pid: number; tid: number; args?: { name?: string } }[];
  };
  const main = new Set(
    trace.traceEvents
      .filter((event) => event.name === "thread_name" && event.args?.name === "CrRendererMain")
      .map((event) => `${event.pid}:${event.tid}`),
  );
  return trace.traceEvents.filter((event) => event.name === "Paint" && main.has(`${event.pid}:${event.tid}`)).length;
}

async function metrics(cdp: CDPSession): Promise<Readonly<Record<string, number>>> {
  const { metrics: list } = await cdp.send("Performance.getMetrics");
  return Object.fromEntries(list.map((metric) => [metric.name, metric.value]));
}

/** A focused terminal with its prompt up and the page at rest, and the page's CDP session with metrics on. */
async function quietTerminal(page: Page): Promise<{ terminal: Locator; cdp: CDPSession }> {
  await countWork(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await expect(terminal).toHaveClass(/\bfocused\b/);
  await atRest(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  return { terminal, cdp };
}

for (const renderer of ["dom", "webgl"] as const) {
  test(`[${renderer}] an idle focused terminal runs no frame callback, layout, paint or WebGL frame while its cursor blinks`, async ({
    page,
    browser,
  }, testInfo) => {
    // Headless Chromium's WebGL is software GL, which the app draws with the DOM unless the GPU is taken as real.
    if (renderer === "webgl") await drawWithWebgl(page);
    const { terminal, cdp } = await quietTerminal(page);
    const grid = expect(terminal.locator(".term-grid"));
    await (renderer === "webgl"
      ? grid.toHaveClass(/\bterm-gpu-active\b/)
      : grid.not.toHaveClass(/\bterm-gpu-active\b/));
    const work = await workSoFar(page);
    const before = await metrics(cdp);
    const paints = await paintsDuring(browser, page, () => page.waitForTimeout(WINDOW_MS));
    const after = await metrics(cdp);
    const done = await workSoFar(page);
    const busy =
      ((after["TaskDuration"] ?? 0) - (before["TaskDuration"] ?? 0)) /
      ((after["Timestamp"] ?? 0) - (before["Timestamp"] ?? 0));
    testInfo.annotations.push({ type: "idle busy", description: `${(busy * 100).toFixed(2)}% of ${WINDOW_MS} ms` });
    expect({
      frames: done.frames - work.frames,
      layouts: (after["LayoutCount"] ?? 0) - (before["LayoutCount"] ?? 0),
      paints,
      webglDraws: done.draws - work.draws,
    }).toEqual({ frames: 0, layouts: 0, paints: 0, webglDraws: 0 });
    // The cursor blinked all the while, on the compositor, over a cell drawn without one.
    await expect(terminal.locator(".term-cursor-blink")).toHaveCount(1);
    if (renderer === "webgl") await expect(terminal).toHaveClass(/\bcursor-hidden\b/);
  });
}

test("a hidden page asks its host nothing and blinks no cursor while it is hidden", async ({ page }) => {
  const { terminal, cdp } = await quietTerminal(page);
  await cdp.send("Network.enable");
  // Every call the page makes (a JSON-RPC request, after the frame's binary header); a stream's credit for output
  // already drawn is an answer, not a call, and may still be on its way as the page hides.
  const asked: string[] = [];
  cdp.on("Network.webSocketFrameSent", (event) => {
    const text = Buffer.from(event.response.payloadData, "base64").toString("latin1");
    const method = /"method":"([^"]+)"/.exec(text)?.[1];
    if (method !== undefined) asked.push(method);
  });
  // Headless Chromium never reports a page hidden, so the page is told it is, as a switched-away tab is.
  await page.evaluate(() => {
    Object.defineProperty(Document.prototype, "visibilityState", { get: () => "hidden", configurable: true });
    Object.defineProperty(Document.prototype, "hidden", { get: () => true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  // Longer than every periodic read the page makes while it is shown (git facts every 5 s).
  await page.waitForTimeout(2 * WINDOW_MS);
  expect(asked).toEqual([]);
  const blink = (): Promise<string[]> =>
    terminal.evaluate((element) =>
      (element.querySelector(".term-cursor-blink")?.getAnimations() ?? []).map((animation) => animation.playState),
    );
  expect(await blink(), "the blink waits for the page to show").toEqual(["paused"]);
  await page.evaluate(() => {
    Object.defineProperty(Document.prototype, "visibilityState", { get: () => "visible", configurable: true });
    Object.defineProperty(Document.prototype, "hidden", { get: () => false, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(await blink(), "and runs again once it shows").toEqual(["running"]);
});
