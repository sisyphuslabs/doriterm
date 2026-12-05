// B12 (#3459 design 3.6): what a page keeps after it has gone somewhere and come back. Twenty pushes of a space's screen
// on a phone, each followed by Back, and fifteen openings of Settings on a desktop, each closed again, must leave the
// page within 1 MB of JS heap and 50 DOM nodes of where it started, after a forced collection.
import { devices, type CDPSession, type Page, type TestInfo } from "@playwright/test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endAgent, startAgent } from "./agents.ts";
import { atRest } from "./at-rest.ts";
import { expect, terminalCount, test } from "./fixtures.ts";
import { seedSpaces } from "./layout-doc.ts";
import { retainedHeap } from "./retained-heap.ts";

// A trace's DOM snapshots keep every node it ever recorded (its streamer on the window holds them), which is the
// harness's memory, not the app's: the counts here are taken with tracing off.
test.use({ trace: "off" });

const HEAP_BUDGET = 1024 * 1024;
const NODE_BUDGET = 50;

interface Sample {
  /** Object bytes after a collection (retainedHeap); the budget's measure. */
  readonly heap: number | null;
  /** V8's used heap, compiled code included: reported beside it, not gated. */
  readonly used: number | null;
  readonly nodes: number;
  readonly listeners: number | null;
}

/**
 * Chromium: the heap and every DOM node the renderer still holds, detached ones included, after a full collection.
 * Other engines have no such protocol, so they count the nodes still in the document.
 */
async function sample(page: Page, cdp: CDPSession | null): Promise<Sample> {
  await atRest(page);
  if (cdp === null) {
    const nodes = await page.evaluate(() => {
      const walk = document.createTreeWalker(document, NodeFilter.SHOW_ALL);
      let count = 0;
      while (walk.nextNode() !== null) count += 1;
      return count;
    });
    return { heap: null, used: null, nodes, listeners: null };
  }
  // This pass and the snapshot's own: the first can only finalize what the second frees (weak callbacks, wrappers).
  await cdp.send("HeapProfiler.collectGarbage");
  const heap = await retainedHeap(cdp);
  const { usedSize } = await cdp.send("Runtime.getHeapUsage");
  const { nodes, jsEventListeners } = await cdp.send("Memory.getDOMCounters");
  return { heap, used: usedSize, nodes, listeners: jsEventListeners };
}

/** Keeps the run's series beside its results, so a red run says how far each cycle drifted. */
async function report(testInfo: TestInfo, name: string, series: readonly Sample[]): Promise<void> {
  const path = testInfo.outputPath(`${name}-${testInfo.project.name}.json`);
  writeFileSync(path, JSON.stringify(series));
  await testInfo.attach(`${name}-${testInfo.project.name}`, { path, contentType: "application/json" });
}

/**
 * Nodes are counted from before the first visit: a page that keeps the last screen it left holds it from the first
 * visit on. The heap is counted from after it: the first visit loads the screen's chunk once per page, and what the
 * budget bounds is what each further visit leaves.
 */
function expectWithinBudget(series: readonly Sample[]): void {
  const [before, warm] = series;
  const last = series.at(-1);
  if (before === undefined || warm === undefined || last === undefined) throw new Error("no samples");
  expect(last.nodes - before.nodes, "DOM nodes kept").toBeLessThanOrEqual(NODE_BUDGET);
  if (warm.heap !== null && last.heap !== null)
    expect(last.heap - warm.heap, "JS heap bytes kept").toBeLessThanOrEqual(HEAP_BUDGET);
}

const cdpFor = async (page: Page, browserName: string): Promise<CDPSession | null> =>
  browserName === "chromium" ? page.context().newCDPSession(page) : null;

test.describe("a phone's push and Back", () => {
  const { defaultBrowserType: _engine, ...phone } = devices["iPhone 14"];
  test.use({ ...phone, serviceWorkers: "block" });

  test("twenty pushes of a space's screen, each undone by Back, keep no memory", async ({
    page,
    browserName,
  }, testInfo) => {
    test.setTimeout(180_000);
    const address = startAgent("host", "keeper", "idle", "website");
    try {
      seedSpaces([
        {
          id: "spc-web",
          name: "website",
          folder: mkdtempSync(join(tmpdir(), "memory-retention-")),
          tabs: [{ id: "tb-keeper", name: "", terminal: address }],
        },
      ]);
      await page.goto("/?v=spaces");
      const row = page
        .getByRole("main")
        .getByRole("button", { name: /^website\b/ })
        .first();
      await expect(row).toBeVisible({ timeout: 20_000 });
      const cdp = await cdpFor(page, browserName);
      const series = [await sample(page, cdp)];
      const cycle = async (): Promise<Sample> => {
        await row.click();
        await expect(page.getByRole("heading", { level: 1, name: "website", exact: true })).toBeVisible();
        await page.getByRole("button", { name: "Back to spaces" }).click();
        await expect(page.getByRole("heading", { level: 1, name: "Spaces", exact: true })).toBeVisible();
        await expect(page.locator("[data-push-layer]")).toHaveCount(1);
        return sample(page, cdp);
      };
      // oxlint-disable-next-line no-await-in-loop -- each cycle navigates the one page the last one left
      for (let n = 0; n < 20; n += 1) series.push(await cycle());
      await report(testInfo, "push-back", series);
      expectWithinBudget(series);
    } finally {
      endAgent("host", address);
    }
  });
});

test.describe("Settings opened and closed", () => {
  test.use({ serviceWorkers: "block" });

  test("fifteen openings of Settings, each closed again, keep no memory", async ({ page, browserName }, testInfo) => {
    test.setTimeout(180_000);
    await page.goto("/");
    await terminalCount(page);
    const link = page.getByRole("link", { name: "Settings" });
    await expect(link).toBeVisible();
    const cdp = await cdpFor(page, browserName);
    const series = [await sample(page, cdp)];
    const cycle = async (): Promise<Sample> => {
      await link.click();
      await expect(page).toHaveURL(/\/settings$/);
      await expect(page.getByRole("button", { name: "Close settings" }).first()).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByRole("complementary", { name: "Workspace" })).toBeVisible();
      return sample(page, cdp);
    };
    // oxlint-disable-next-line no-await-in-loop -- each cycle navigates the one page the last one left
    for (let n = 0; n < 15; n += 1) series.push(await cycle());
    await report(testInfo, "settings", series);
    expectWithinBudget(series);
  });
});
