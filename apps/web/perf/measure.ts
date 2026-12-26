import type { CDPSession, Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Attribution, type AttributionMetrics, attribute } from "./attribution.ts";
import { type FrameMetrics, frameMetrics } from "./frame-metrics.ts";
import { percentile } from "./key-probe.ts";
import { nextPaint, type ProbeRecord, recording } from "./probe.ts";
import { type TraceEvent, summarizeTrace } from "./trace-summary.ts";

/** One scenario's numbers from one round of one build. Chromium-only fields are null on WebKit. */
export interface ScenarioRun extends FrameMetrics, AttributionMetrics {
  readonly scenario: string;
  readonly build: string;
  readonly engine: string;
  readonly round: number;
  readonly cpuMs: number | null;
  readonly restyled: number | null;
  readonly forced: number | null;
  readonly heapMB: number | null;
  /** Key -> painted glyph, median and p95 over the scenario's keys (typing scenarios only, else null). */
  readonly keyP50Ms: number | null;
  readonly keyP95Ms: number | null;
  /** Key -> the host's echo on the grid (not a prediction), median and p95, where the scenario reports it. */
  readonly echoP50Ms: number | null;
  readonly echoP95Ms: number | null;
  /** Start of the wait -> the person can type, where the scenario is a wait (load.perf.ts), else null. */
  readonly readyMs: number | null;
  /** Which interaction INP was and which scripts the long frames ran (Event Timing + LoAF, #3459 M4). */
  readonly attribution: Attribution;
}

/** What a typing scenario's action hands back: each key's time to its painted glyph, in ms. */
export interface TypedKeys {
  readonly keyMs: readonly number[];
  readonly echoMs?: readonly number[];
}

/** What a scenario that is one wait hands back: how long it lasted, in ms. */
export interface Waited {
  readonly readyMs: number;
}

const BUILD = process.env["PERF_BUILD"] ?? "candidate";
const ROUND = Number(process.env["PERF_ROUND"] ?? "0");
const OUT = process.env["PERF_OUT"] ?? join(import.meta.dirname, "..", "perf-out", "runs");
/** The categories DevTools' Performance panel records: tasks, style and layout with their JS stacks. */
const CATEGORIES = ["devtools.timeline", "disabled-by-default-devtools.timeline", "v8.execute"];

const engineOf = (page: Page): string => page.context().browser()?.browserType().name() ?? "unknown";

/** The page's CDP session on Chromium (null elsewhere), created once per page. */
const sessions = new WeakMap<Page, CDPSession>();
export async function cdpOf(page: Page): Promise<CDPSession | null> {
  if (engineOf(page) !== "chromium") return null;
  const known = sessions.get(page);
  if (known !== undefined) return known;
  const session = await page.context().newCDPSession(page);
  sessions.set(page, session);
  return session;
}

async function readTrace(cdp: CDPSession): Promise<TraceEvent[]> {
  const done = new Promise<string>((resolve) =>
    cdp.once("Tracing.tracingComplete", (event) => resolve(event.stream ?? "")),
  );
  await cdp.send("Tracing.end");
  const stream = await done;
  let text = "";
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- IO.read hands the trace over in order, one chunk after another
    const chunk = await cdp.send("IO.read", { handle: stream });
    text += chunk.base64Encoded === true ? Buffer.from(chunk.data, "base64").toString("utf8") : chunk.data;
    if (chunk.eof) break;
  }
  await cdp.send("IO.close", { handle: stream });
  const parsed: unknown = JSON.parse(text);
  const events = Array.isArray(parsed) ? parsed : Reflect.get(Object(parsed), "traceEvents");
  if (!Array.isArray(events)) throw new Error("Tracing.end streamed no traceEvents");
  return events as TraceEvent[];
}

async function heapAfterGc(cdp: CDPSession): Promise<number> {
  await cdp.send("HeapProfiler.collectGarbage");
  const { usedSize } = await cdp.send("Runtime.getHeapUsage");
  return usedSize / 1024 / 1024;
}

/**
 * Runs `action` once while recording, then writes its numbers to PERF_OUT as `<build>-<engine>-<scenario>-<round>.json`
 * and returns them. Chromium traces the action (CPU ms, restyled elements, forced passes) and reads the heap after a
 * full collection; every engine records frames, long frames and INP through the in-page probe, attributed to their
 * interaction and scripts where the engine reports them (perf/attribution.ts).
 */
export async function measure(
  page: Page,
  scenario: string,
  action: () => Promise<void | TypedKeys | Waited>,
): Promise<ScenarioRun> {
  const engine = engineOf(page);
  const cdp = await cdpOf(page);
  await nextPaint(page);
  if (cdp !== null)
    await cdp.send("Tracing.start", {
      traceConfig: { includedCategories: CATEGORIES, recordMode: "recordAsMuchAsPossible" },
      transferMode: "ReturnAsStream",
    });
  let events: TraceEvent[] | null = null;
  let record: ProbeRecord;
  let typed: TypedKeys | undefined;
  let readyMs: number | null = null;
  try {
    await recording(page, true);
    const result = await action();
    if (result && "readyMs" in result) readyMs = result.readyMs;
    else if (result) typed = result;
    await nextPaint(page);
  } finally {
    // A scenario that throws still ends its trace (tracing is browser-wide, and the next scenario starts its own) and
    // stops the probe; the error then fails the test as it would have.
    record = await recording(page, false).catch(() => ({ frames: [], longFrames: null, events: [] }));
    if (cdp !== null) events = await readTrace(cdp);
  }
  const frames = frameMetrics(record);
  const { metrics, inp, top } = attribute(record);
  const trace = events === null ? null : summarizeTrace(events);
  const run: ScenarioRun = {
    scenario,
    build: BUILD,
    engine,
    round: ROUND,
    ...frames,
    ...metrics,
    cpuMs: trace?.cpuMs ?? null,
    restyled: trace?.restyled ?? null,
    forced: trace?.forced ?? null,
    heapMB: cdp === null ? null : await heapAfterGc(cdp),
    keyP50Ms: typed ? percentile(typed.keyMs, 50) : null,
    keyP95Ms: typed ? percentile(typed.keyMs, 95) : null,
    echoP50Ms: typed?.echoMs ? percentile(typed.echoMs, 50) : null,
    echoP95Ms: typed?.echoMs ? percentile(typed.echoMs, 95) : null,
    readyMs,
    attribution: { inp, top },
  };
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, `${BUILD}-${engine}-${scenario}-${ROUND}.json`), `${JSON.stringify(run, null, 2)}\n`);
  return run;
}
