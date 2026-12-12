/**
 * The render bench (#670, apps/web/bench/render.bench.ts) inside the packaged app instead of a browser tab: N panes
 * in one tab of the app's own core, each running producer.mjs, measured with the same probe and Chromium metrics.
 * Kept phases: visible (paced workload, every pane in view), hidden (same workload, another tab selected) and unpaced
 * (drawing throughput). The Close-prompt phase is left out. The record matches the bench's BenchRun fields it fills.
 */
import type { CDPSession, Page } from "@playwright/test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Core, killTerminal, layoutOf, runTerminal, writeLayout } from "./core-rpc.ts";

const CHUNK = Array.from({ length: 10 }, (_, line) => {
  const tag = line % 4 === 0 ? "\u001b[32mINFO\u001b[0m" : line % 4 === 1 ? "\u001b[33mWARN\u001b[0m" : "info";
  return `${tag} compiling packages/module-${line}/src/index.ts ${"=".repeat(24)} ${String(line * 37).padStart(4, "0")}`;
}).join("\n");

type Metrics = Readonly<Record<string, number>>;
const metrics = async (cdp: CDPSession): Promise<Metrics> => {
  const { metrics: list } = await cdp.send("Performance.getMetrics");
  return Object.fromEntries(list.map((metric) => [metric.name, metric.value]));
};
const busy = (before: Metrics, after: Metrics): number =>
  ((after["TaskDuration"] ?? 0) - (before["TaskDuration"] ?? 0)) /
  ((after["Timestamp"] ?? 0) - (before["Timestamp"] ?? 0));

async function filesDone(dir: string, panes: number, phase: number): Promise<void> {
  const deadline = Date.now() + 180_000;
  for (let pane = 0; pane < panes; pane += 1) {
    while (!existsSync(join(dir, `done${phase}-${pane}`))) {
      if (Date.now() > deadline) throw new Error(`pane ${pane} did not finish phase ${phase}`);
      // oxlint-disable-next-line no-await-in-loop -- the programs are other processes; their files are read again
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}

const allShow = async (page: Page, addresses: readonly string[], text: string): Promise<void> => {
  const showing = { list: addresses, wanted: text };
  await page
    .waitForFunction(
      ({ list, wanted }) => {
        // Whitespace removed on both sides: a narrow pane wraps the line, and each row is padded to the pane's width.
        const read = Reflect.get(window, "benchPaneText") as (address: string) => string;
        return list.every((address) => read(address).replace(/\s/g, "").includes(wanted.replace(/\s/g, "")));
      },
      showing,
      { polling: 50, timeout: 180_000 },
    )
    .catch(async (error: unknown) => {
      const seen = await page.evaluate(({ list, wanted }) => {
        const read = Reflect.get(window, "benchPaneText") as (address: string) => string;
        const mounted = list.filter((address) => document.querySelector(`[data-terminal="${address}"]`) !== null);
        const has = (address: string): boolean => read(address).replace(/\s/g, "").includes(wanted.replace(/\s/g, ""));
        const missing = list.find((address) => !has(address)) ?? "";
        return {
          showing: list.filter(has).length,
          mounted: mounted.length,
          viewport: `${innerWidth}x${innerHeight}`,
          firstMissing: read(missing).slice(-160),
        };
      }, showing);
      throw new Error(`${seen.showing}/${addresses.length} panes show "${text}" (${JSON.stringify(seen)})`, {
        cause: error,
      });
    });
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
};

const recording = (page: Page, on: boolean) =>
  page.evaluate((value) => {
    const probe = Reflect.get(window, "benchProbe") as { recording: boolean; frames: number[]; longTasks: number[] };
    if (value) {
      probe.frames.length = 0;
      probe.longTasks.length = 0;
    }
    probe.recording = value;
    return { frames: [...probe.frames], longTasks: [...probe.longTasks] };
  }, on);

function frameStats(stamps: readonly number[]): { frames: number; p50: number; p95: number; max: number } {
  const intervals = stamps
    .slice(1)
    .map((stamp, at) => stamp - (stamps[at] ?? stamp))
    .toSorted((a, b) => a - b);
  const rank = (p: number): number => intervals[Math.max(1, Math.ceil((p * intervals.length) / 100)) - 1] ?? 0;
  return { frames: intervals.length, p50: rank(50), p95: rank(95), max: intervals.at(-1) ?? 0 };
}

export interface InAppBenchRun {
  readonly build: string;
  readonly panes: number;
  readonly visible: {
    readonly frames: number;
    readonly frameP50: number;
    readonly frameP95: number;
    readonly frameMax: number;
    readonly busyShare: number;
    readonly longTasks: number;
    readonly longTaskMs: number;
    readonly catchUpMs: number;
    readonly heapMB: number;
    readonly domNodes: number;
  };
  readonly hidden: { readonly busyShare: number; readonly showCatchUpMs: number };
  readonly unpaced: { readonly drawnBytesPerSec: number };
}

export interface BenchSetup {
  readonly core: Core;
  readonly bun: string;
  readonly producer: string;
  readonly folder: string;
  /** The layout the app had, written back afterwards. */
  readonly restore: unknown;
}

export async function benchInApp(page: Page, setup: BenchSetup, build: string, panes: number): Promise<InAppBenchRun> {
  const dir = mkdtempSync(join(tmpdir(), "bench-"));
  writeFileSync(join(dir, "chunk"), CHUNK);
  const started: string[] = [];
  try {
    for (let pane = 0; pane < panes; pane += 1) {
      started.push(runTerminal(setup.core, [setup.bun, setup.producer, dir, String(pane)], setup.folder));
    }
    const idleArgv = process.platform === "win32" ? ["cmd.exe", "/d", "/k"] : ["sh", "-c", "exec sleep 3600"];
    const idle = runTerminal(setup.core, idleArgv, setup.folder);
    started.push(idle);
    const addresses = started.slice(0, panes);
    // Each pane count gets tabs of its own ids: the 15-pane bench run after the 1-pane one in the same launch wrote
    // its terminals into the same "tb-bench" tab, and the app, reloaded, mounted all 15 panes blank (#3675).
    writeLayout(
      setup.core,
      layoutOf(
        [
          { id: `tb-bench-${panes}`, name: "bench", terminals: addresses },
          { id: `tb-idle-${panes}`, name: "idle", terminals: [idle] },
        ],
        setup.folder,
      ),
    );
    await page.reload();
    await allShow(page, addresses, "bench-ready-");
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");

    await recording(page, true);
    const before = await metrics(cdp);
    writeFileSync(join(dir, "go1"), "");
    await filesDone(dir, panes, 1);
    const produced = performance.now();
    await allShow(page, addresses, "bench-end-1-");
    const caughtUp = performance.now();
    const after = await metrics(cdp);
    const probe = await recording(page, false);
    await cdp.send("HeapProfiler.collectGarbage");
    const kept = await metrics(cdp);
    const frames = frameStats(probe.frames);

    const tab = (name: string) => page.getByRole("tablist", { name: "Tabs" }).getByRole("tab", { name });
    await tab("idle").click();
    const hiddenBefore = await metrics(cdp);
    writeFileSync(join(dir, "go2"), "");
    await filesDone(dir, panes, 2);
    const hiddenAfter = await metrics(cdp);
    await tab("bench").click();
    const shown = performance.now();
    await allShow(page, addresses, "bench-end-2-");
    const shownCaughtUp = performance.now();

    const flood = performance.now();
    writeFileSync(join(dir, "go3"), "");
    await allShow(page, addresses, "bench-end-3-");
    const drawn = performance.now();
    const eol = process.platform === "win32" ? "\r\n" : "\n";
    const bytes = panes * 600 * (CHUNK.replaceAll("\n", eol).length + eol.length);
    await cdp.detach();
    return {
      build,
      panes,
      visible: {
        frames: frames.frames,
        frameP50: frames.p50,
        frameP95: frames.p95,
        frameMax: frames.max,
        busyShare: busy(before, after),
        longTasks: probe.longTasks.length,
        longTaskMs: probe.longTasks.reduce((sum, ms) => sum + ms, 0),
        catchUpMs: caughtUp - produced,
        heapMB: (kept["JSHeapUsedSize"] ?? 0) / 1024 / 1024,
        domNodes: kept["Nodes"] ?? 0,
      },
      hidden: { busyShare: busy(hiddenBefore, hiddenAfter), showCatchUpMs: shownCaughtUp - shown },
      unpaced: { drawnBytesPerSec: bytes / ((drawn - flood) / 1000) },
    };
  } finally {
    // The terminals go first, each on its own: a machine out of resources (Windows' desktop heap with every pane's
    // console host live) fails the next process start, and a failed layout write must not leave them running.
    const failures: unknown[] = [];
    for (const address of started) {
      try {
        killTerminal(setup.core, address);
      } catch (error) {
        failures.push(error);
      }
    }
    try {
      writeLayout(setup.core, setup.restore);
    } catch (error) {
      failures.push(error);
    }
    rmSync(dir, { recursive: true, force: true });
    if (failures.length > 0)
      console.error(`render-in-app: cleanup failed ${failures.length} times: ${String(failures[0])}`);
  }
}
