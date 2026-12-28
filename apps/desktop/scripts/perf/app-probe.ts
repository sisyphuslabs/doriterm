/**
 * The desktop baseline probe (#3459 W1): packaged builds of the app, each under a label, launched round by round in
 * an order that alternates (A B, B A, ...) so drift on the runner falls on both. Two labels of one build are the A/A
 * noise; two builds (another git ref, another Electron) are an A/B. Per launch: the cold-launch steps
 * (launch-timing.ts), the GPU path, a screenshot of the restored terminal, total memory with 1 and with 15 terminals,
 * key-to-glyph latency, and (rounds below --bench-rounds) the render bench at 1/15/50 panes inside the app.
 *
 *   node scripts/perf/app-probe.ts --app a1=<Doriterm.exe> --app a2=<copy> --hc <hc> --state <dir> --out <dir>
 *     [--rounds 5] [--scale 1] [--force-scale] [--phases launch,memory,typing,shot,bench] [--bench-rounds 2]
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { Browser, Page } from "@playwright/test";
import {
  coreScreens,
  corePids,
  killTerminal,
  layoutOf,
  liveTerminals,
  readLayout,
  runTerminal,
  stopCore,
  writeLayout,
} from "./core-rpc.ts";
import { cdpSocket, launchTiming, type RunningApp, startApp } from "./launch-timing.ts";
import { addProbe, keyToGlyph, pageTerminals, rendererInfo, waitForFocusedText } from "./page-probes.ts";
import { guiObjects } from "./gui-objects.ts";
import { census, memoryOf } from "./process-memory.ts";
import { startRelayGuard } from "./relay-guard.ts";
import { benchInApp } from "./render-in-app.ts";
import {
  type Label,
  PROMPT,
  SHELL_ARGV,
  WINDOWS,
  appArgs,
  attach,
  labelState,
  quit,
  seed,
  showSample,
} from "./app-session.ts";
import { textAtScale, textProblems } from "./text-at-scale.ts";

const { values } = parseArgs({
  options: {
    app: { type: "string", multiple: true, default: [] },
    hc: { type: "string", default: process.env["HC_BIN"] ?? "hc" },
    state: { type: "string", default: "perf-state" },
    out: { type: "string", default: "perf-out" },
    rounds: { type: "string", default: "5" },
    scale: { type: "string", default: "1" },
    "force-scale": { type: "boolean", default: false },
    phases: { type: "string", default: "launch,memory,typing,shot,bench" },
    "bench-rounds": { type: "string", default: "2" },
    // A hosted Windows runner's session runs out of desktop heap with 50 live terminals (each pane's console host), and
    // every later process start fails (0xC0000142); there the bench stops at 15 panes.
    panes: { type: "string", default: process.platform === "win32" ? "1,15" : "1,15,50" },
    keys: { type: "string", default: "40" },
  },
});

const scale = Number(values.scale);
const forceScale = values["force-scale"];
const phases = new Set(values.phases.split(","));
const out = resolve(values.out);
const tag = `s${Math.round(scale * 100)}`;
mkdirSync(join(out, "shots"), { recursive: true });
const labels = values.app.map((spec) => {
  const at = spec.indexOf("=");
  if (at <= 0) throw new Error(`--app takes LABEL=EXECUTABLE, got ${spec}`);
  return labelState(spec.slice(0, at), resolve(spec.slice(at + 1)), resolve(values.state), resolve(values.hc));
});
const bun =
  execFileSync(WINDOWS ? "where" : "which", ["bun"])
    .toString()
    .split(/\r?\n/)[0] ?? "bun";
const producer = join(import.meta.dirname, "producer.mjs");
const idle = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function gpuInfo(browserWs: string): Promise<unknown> {
  const cdp = await cdpSocket(browserWs);
  try {
    const reply = await cdp.send("SystemInfo.getInfo");
    const gpu = (reply["result"] as { gpu?: Record<string, unknown> } | undefined)?.gpu ?? {};
    return {
      devices: gpu["devices"],
      featureStatus: gpu["featureStatus"],
      driverBugWorkarounds: gpu["driverBugWorkarounds"],
      aux: gpu["auxAttributes"],
    };
  } finally {
    cdp.close();
  }
}

const records: Record<string, unknown>[] = [];
const benches: unknown[] = [];
const gpu: Record<string, unknown> = {};
const benchErrors: unknown[] = [];

/** Total memory with the restored terminal and 14 more beside it in one tab, after they have settled. */
async function memoryWith15(page: Page, label: Label, pid: number): Promise<unknown> {
  const before = readLayout(label.core).value;
  const first = liveTerminals(label.core)[0] ?? "";
  const extra = Array.from({ length: 14 }, () => runTerminal(label.core, SHELL_ARGV, label.dir));
  try {
    writeLayout(label.core, layoutOf([{ id: "tb-m15", name: "m15", terminals: [first, ...extra] }], label.dir));
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll("[data-terminal]").length >= 15, null, {
      timeout: 60_000,
    });
    await idle(5000);
    return memoryOf(pid, corePids(label.core));
  } finally {
    writeLayout(label.core, before);
    for (const address of extra) killTerminal(label.core, address);
  }
}

async function measure(label: Label, round: number, browserOf: (browser: Browser) => void, app: RunningApp) {
  const record: Record<string, unknown> = { label: label.label, round, scale, forceScale };
  record["launch"] = await launchTiming(app, PROMPT, !phases.has("launch"));
  gpu[label.label] ??= await gpuInfo(app.browserWs);
  const { browser, page } = await attach(app);
  browserOf(browser);
  await addProbe(page);
  await page.reload();
  await waitForFocusedText(page, PROMPT);
  record["renderer"] = await rendererInfo(page);
  const pid = app.child.pid ?? 0;
  if (phases.has("shot") && round < 2) {
    // The restored terminal after a reload shows its prompt, not the sample: the sample is printed again to be read.
    await showSample(page, label);
    const text = await textAtScale(page);
    record["text"] = text;
    record["textProblems"] = textProblems(text);
    const path = join(out, "shots", `${label.label}-${tag}-r${round}.png`);
    await page.locator("[data-focused='true'] [data-terminal]").screenshot({ path });
    record["shot"] = path;
  }
  if (phases.has("memory")) {
    await idle(5000);
    record["memory1"] = memoryOf(pid, corePids(label.core));
  }
  if (phases.has("typing")) record["keyMs"] = await keyToGlyph(page, Number(values.keys));
  if (phases.has("memory")) record["memory15"] = await memoryWith15(page, label, pid);
  if (phases.has("bench") && round < Number(values["bench-rounds"])) {
    const setup = { core: label.core, bun, producer, folder: label.dir, restore: readLayout(label.core).value };
    for (const panes of values.panes.split(",").map(Number)) {
      // A failed pane count is recorded on its own; it takes neither the launch's numbers nor the other counts with it.
      try {
        // oxlint-disable-next-line no-await-in-loop -- one pane count at a time
        const run = await benchInApp(page, setup, label.label, panes);
        benches.push({ ...run, round, scale });
        console.log(`app-probe bench ${label.label} ${panes} panes: ${JSON.stringify(run.visible)}`);
      } catch (error) {
        benchErrors.push({ label: label.label, round, panes, error: String(error).slice(0, 2000) });
        console.error(`app-probe bench ${label.label} ${panes} panes failed: ${String(error).slice(0, 600)}`);
      }
    }
  }
  return record;
}

async function launchAndMeasure(label: Label, round: number): Promise<Record<string, unknown>> {
  const app = await startApp(label.exe, appArgs(label, scale, forceScale), label.env);
  let browser: Browser | undefined;
  try {
    return await measure(label, round, (attached) => void (browser = attached), app);
  } catch (error) {
    console.error(`app-probe ${label.label} round ${round}: ${String(error)}`);
    const page = browser
      ?.contexts()
      .flatMap((context) => context.pages())
      .find((candidate) => candidate.url().startsWith("app://"));
    const failed = join(out, "shots", `failed-${label.label}-${tag}-r${round}.png`);
    await page?.screenshot({ path: failed }).catch(() => undefined);
    return {
      core: coreScreens(label.core),
      page: await page?.evaluate(pageTerminals).catch((reason: unknown) => String(reason)),
      label: label.label,
      round,
      scale,
      error: String(error instanceof Error ? (error.stack ?? error.message) : error),
      appLog: app.log.slice(-60),
    };
  } finally {
    await quit(app, browser, corePids(label.core));
  }
}

const guard = await startRelayGuard(bun, join(resolve(values.state), "relay-guard"));
for (const label of labels) label.env["DORIFACE_HOST_BIN"] = guard.hostBin;
try {
  for (const label of labels) {
    // oxlint-disable-next-line no-await-in-loop -- one app at a time on the runner
    await seed(label, scale, forceScale);
  }
  for (let round = 0; round < Number(values.rounds); round += 1) {
    for (const label of round % 2 === 0 ? labels : labels.toReversed()) {
      console.log(`app-probe ${tag}: round ${round + 1}/${values.rounds}, ${label.label}`);
      // oxlint-disable-next-line no-await-in-loop -- launches are sequential: two at once would share the machine
      const record = await launchAndMeasure(label, round);
      record["census"] = census();
      record["gui"] = guiObjects();
      records.push(record);
      console.log(`app-probe ${JSON.stringify({ ...record, appLog: undefined })}`);
    }
  }
} finally {
  guard.stop();
  for (const label of labels) stopCore(label.core);
}
const file = join(out, `app-probe-${tag}.json`);
const result = {
  kind: "app-probe",
  platform: process.platform,
  arch: process.arch,
  scale,
  forceScale,
  gpu,
  records,
  benches,
  benchErrors,
};
writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
console.log(`app-probe: ${records.length} launches, ${benches.length} bench runs written to ${file}`);
if (records.every((record) => "error" in record)) process.exit(1);
// The text gate (#3459 W2): text at this scale that is off the device pixel grid, or not on screen, fails the probe.
const offGrid = records.filter((record) => Array.isArray(record["textProblems"]) && record["textProblems"].length > 0);
for (const record of offGrid)
  console.error(`app-probe text ${String(record["label"])} ${tag}: ${String(record["textProblems"])}`);
if (offGrid.length > 0) process.exit(1);
