// The render bench (#670): N live panes (1, 15, 50 by default) in one tab, each pane's program writing the same fixed
// workload, measured from outside the app (Chromium's own metrics over CDP and a probe added before the page loads), so
// the same spec measures the last release's build and the candidate's. A second phase repeats the workload with the
// panes' tab not selected, in a document that stays visible: the deselected-tab cost (B15; a hidden document is
// hidden-document.bench.ts). A third clicks the tab's Close while the panes write: the Close prompt
// budget (#986). The last prints a fixed byte count per pane as fast as it can: drawing throughput, which the paced
// phases cannot show (#844). One JSON file per pane count lands in BENCH_OUT.
import type { CDPSession, Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "../e2e/fixtures.ts";
import { clearLayout, seedLayout } from "../e2e/layout-doc.ts";
import { setConfirmClose } from "../e2e/close-confirm.ts";
import { hcOn } from "../e2e/machine-switch.ts";
import { CLOSE_CLICKS, closePrompt } from "./close-prompt.ts";
import { busy, type Metrics, metricsOf } from "./main-thread.ts";
import { installRenderProbe, recording } from "./render-probe.ts";
import { type BenchRun, frameStats, gridTree, workloadBytes } from "./render-stats.ts";
import { producersDone, program, UNPACED, WORKLOAD } from "./workload.ts";

const PANES = (process.env["BENCH_PANES"] ?? "1,15,50").split(",").map(Number);
const BUILD = process.env["BENCH_BUILD"] ?? "candidate";
const OUT = process.env["BENCH_OUT"] ?? join(import.meta.dirname, "..", "bench-out", "runs");

async function metrics(cdp: CDPSession): Promise<Metrics> {
  const { metrics: list } = await cdp.send("Performance.getMetrics");
  return metricsOf(list);
}

type PaneText = (address: string) => string;

const nextFrame = (page: Page) =>
  page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

/**
 * Resolves once every listed terminal shows `text`, then lets one more frame pass: with WebGL the text is read from the
 * core, so that frame is the one that draws it; a DOM build waits the same frame, so both are measured alike.
 */
const allShow = async (page: Page, addresses: readonly string[], text: string) => {
  await page.waitForFunction(
    ({ addresses: list, text: wanted }) => {
      const read = Reflect.get(window, "benchPaneText") as PaneText;
      return list.every((address) => read(address).includes(wanted));
    },
    { addresses, text },
    { polling: 50, timeout: 120_000 },
  );
  await nextFrame(page);
};

/** Every listed terminal's text as the page shows it now. */
const shownText = (page: Page, addresses: readonly string[]) =>
  page.evaluate((list) => {
    const read = Reflect.get(window, "benchPaneText") as PaneText;
    return list.map((address) => read(address));
  }, addresses);

/** Resolves once every listed terminal's text differs from `before`: output written since then is on the page. */
const allChanged = async (page: Page, addresses: readonly string[], before: readonly string[]) => {
  await page.waitForFunction(
    ({ addresses: list, before: was }) => {
      const read = Reflect.get(window, "benchPaneText") as PaneText;
      return list.every((address, at) => read(address) !== was[at]);
    },
    { addresses, before },
    { polling: 50, timeout: 120_000 },
  );
  await nextFrame(page);
};

/** Ends a terminal the bench started; one that has already ended and been removed is done, not an error (#2810). */
function killIfLive(address: string): void {
  try {
    hcOn("host", ["kill", address]);
  } catch (error) {
    if (!(error instanceof Error && error.message.includes('"kind":"not_found"'))) throw error;
  }
}

for (const panes of PANES) {
  test(`render bench: ${panes} panes`, async ({ page }) => {
    const dir = mkdtempSync(join(tmpdir(), "bench-"));
    writeFileSync(join(dir, "chunk"), WORKLOAD.chunk);
    const started: string[] = [];
    try {
      for (let pane = 0; pane < panes; pane += 1) {
        const out = hcOn("host", ["run", "--bg", "--name", `bench-${pane}`, "--", ...program(dir, pane)]);
        started.push(String((JSON.parse(out) as { address: string }).address));
      }
      const idle = String(
        (
          JSON.parse(hcOn("host", ["run", "--bg", "--name", "bench-idle", "--", "sh", "-c", "exec sleep 3600"])) as {
            address: string;
          }
        ).address,
      );
      started.push(idle);
      const addresses = started.slice(0, panes);
      seedLayout([
        { id: "tb-bench", name: "bench", root: gridTree(addresses) },
        { id: "tb-idle", name: "idle", root: [{ pane: "bench-idle", terminal: idle }] },
      ]);
      await page.addInitScript(installRenderProbe);
      // The question comes every time, whatever hc last reported running in the panes (confirm-close-surface).
      await setConfirmClose(page, "always");
      await allShow(page, addresses, "bench-ready-");
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Performance.enable");

      // Visible: every pane in view while the programs write.
      await page.evaluate(recording, true);
      const before = await metrics(cdp);
      writeFileSync(join(dir, "go1"), "");
      await producersDone(dir, panes, 1);
      const produced = performance.now();
      await allShow(page, addresses, "bench-end-1-");
      const caughtUpVisible = performance.now();
      const after = await metrics(cdp);
      const probe = await page.evaluate(recording, false);
      // Heap and DOM nodes after a full collection: what the page keeps, not what garbage collection had not reached yet.
      // Read at the end of the workload they swung 30 MB and 50,000 nodes between runs of one build (#1037).
      await cdp.send("HeapProfiler.collectGarbage");
      const kept = await metrics(cdp);
      const frames = frameStats(probe.frames);

      // Hidden: the same workload with the idle tab selected, then the bench tab selected again.
      const tab = (name: string) => page.getByRole("tablist", { name: "Tabs" }).getByRole("tab", { name });
      await tab("idle").click();
      await expect(page.locator(`[data-terminal="${addresses[0]}"]`)).toBeHidden();
      const hiddenBefore = await metrics(cdp);
      writeFileSync(join(dir, "go2"), "");
      await producersDone(dir, panes, 2);
      const hiddenAfter = await metrics(cdp);
      await tab("bench").click();
      const shown = performance.now();
      await allShow(page, addresses, "bench-end-2-");
      const caughtUp = performance.now();

      // Prompt: the workload once more, every pane in view, and the bench tab's Close clicked while it runs. The first
      // click waits until every pane shows output of this phase, so no click lands before the page is drawing it.
      const idleText = await shownText(page, addresses);
      writeFileSync(join(dir, "goprompt"), "");
      await allChanged(page, addresses, idleText);
      const closeMs: number[] = [];
      for (let click = 0; click < CLOSE_CLICKS; click += 1) {
        // oxlint-disable-next-line no-await-in-loop -- one click at a time, each answered before the next
        closeMs.push(await closePrompt(page));
      }
      writeFileSync(join(dir, "stopprompt"), "");
      await producersDone(dir, panes, "prompt");
      await allShow(page, addresses, "bench-end-prompt-");

      // Unpaced: every pane in view while each program prints its bytes as fast as the core takes them.
      const flood = performance.now();
      writeFileSync(join(dir, "go3"), "");
      await allShow(page, addresses, "bench-end-3-");
      const drawn = performance.now();
      const bytes = addresses.reduce((sum, _, pane) => sum + workloadBytes(UNPACED, pane, 3), 0);

      const run: BenchRun = {
        build: BUILD,
        panes,
        visible: {
          frames: frames.frames,
          frameP50: frames.p50,
          frameP95: frames.p95,
          frameMax: frames.max,
          busyShare: busy(before, after),
          longTasks: probe.longTasks.length,
          longTaskMs: probe.longTasks.reduce((sum, ms) => sum + ms, 0),
          catchUpMs: caughtUpVisible - produced,
          heapMB: (kept["JSHeapUsedSize"] ?? 0) / 1024 / 1024,
          domNodes: kept["Nodes"] ?? 0,
        },
        hidden: { busyShare: busy(hiddenBefore, hiddenAfter), showCatchUpMs: caughtUp - shown },
        prompt: { closeMs },
        unpaced: { drawnBytesPerSec: bytes / ((drawn - flood) / 1000) },
      };
      mkdirSync(OUT, { recursive: true });
      writeFileSync(join(OUT, `render-${BUILD}-${panes}-${Date.now()}.json`), `${JSON.stringify(run)}\n`);
      console.log(`render bench ${BUILD} ${panes} panes: ${JSON.stringify(run)}`);
    } finally {
      clearLayout();
      for (const address of started) killIfLive(address);
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
