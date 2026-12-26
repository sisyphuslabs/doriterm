#!/usr/bin/env bun
/**
 * `bun run bench:render` (#670): runs the render bench (render.bench.ts) and prints its table.
 *
 *   bun bench/run.ts [--panes 1,15,50] [--rounds N] [--out DIR] [--build LABEL=WEB_DIST ...]
 *                    [--compare BASELINE_LABEL --thresholds FILE]
 *   bun bench/run.ts --merge DIR [--merge DIR ...] [--rounds N] [--out DIR] [--compare BASELINE_LABEL --thresholds FILE]
 *
 * With no --build the web app is built from this checkout and labelled `candidate`. Each --build serves a prebuilt web
 * app; every round runs each build once, in an order that alternates round by round so drift on the runner falls on both.
 * --compare checks every other build against the named one with the thresholds file and exits 1 on a regression.
 * The runs, the table and the verdict are written to the out dir (render-bench.json, render-bench.md).
 * --merge runs nothing: it reads the runs earlier benches left in each DIR's runs folder (their --out) and writes one
 * table and one verdict over all of them, as a single bench would. CI benches each pane count on a runner of its own,
 * every build of a pane count on the same runner, and merges them (#3846).
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { inOrder } from "./in-order.ts";
import { type BenchRun, type Thresholds, compareRuns, renderTable, renderVerdict } from "./render-stats.ts";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    panes: { type: "string", default: "1,15,50" },
    rounds: { type: "string" },
    out: { type: "string", default: "bench-out" },
    build: { type: "string", multiple: true, default: [] },
    compare: { type: "string" },
    thresholds: { type: "string", default: join(import.meta.dir, "thresholds.json") },
    merge: { type: "string", multiple: true, default: [] },
  },
});

const WEB = join(import.meta.dir, "..");
const out = resolve(values.out);
const rounds = Number(values.rounds ?? 1);
if (!Number.isInteger(rounds) || rounds < 1)
  throw new Error(`--rounds must be a positive integer, got ${values.rounds}`);
const merging = values.merge.length > 0;
if (merging && values.build.length > 0) throw new Error("--merge reads earlier runs; it takes no --build");
const builds = values.build.map((spec) => {
  const at = spec.indexOf("=");
  if (at <= 0) throw new Error(`--build takes LABEL=WEB_DIST, got ${spec}`);
  return { label: spec.slice(0, at), dist: resolve(spec.slice(at + 1)) };
});
if (builds.length === 0 && !merging) builds.push({ label: "candidate", dist: "" });
const runsDir = join(out, "runs");
// The table and the medians are this invocation's runs only: an earlier bench into the same --out left its own (#844).
if (!merging) {
  rmSync(runsDir, { recursive: true, force: true });
  mkdirSync(runsDir, { recursive: true });
}

const readRuns = (dir: string): BenchRun[] =>
  readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .toSorted()
    .map((name) => JSON.parse(readFileSync(join(dir, name), "utf8")) as BenchRun);

/**
 * Every run the benches in `dirs` left, refusing any pane count measured in two of them: rounds would be
 * pooled across runners, and the comparison holds only between builds measured on one runner.
 */
function mergedRuns(dirs: readonly string[]): BenchRun[] {
  const seen = new Map<number, string>();
  const all = dirs.flatMap((dir) => {
    const found = readRuns(join(resolve(dir), "runs"));
    for (const key of new Set(found.map((run) => run.panes))) {
      const other = seen.get(key);
      if (other !== undefined) throw new Error(`--merge: ${other} and ${dir} both measured ${key} panes`);
      seen.set(key, dir);
    }
    return found;
  });
  if (all.length === 0) throw new Error(`--merge: no runs in ${dirs.join(", ")}`);
  mkdirSync(out, { recursive: true });
  // The order one bench's runs folder sorts into: by build, then by pane count.
  return all.toSorted((a, b) => (a.build === b.build ? a.panes - b.panes : a.build < b.build ? -1 : 1));
}

await inOrder(
  Array.from({ length: merging ? 0 : rounds }, (_, round) => round),
  async (round) => {
    const order = round % 2 === 0 ? builds : builds.toReversed();
    await inOrder(order, async (build) => {
      console.log(`render bench: round ${round + 1}/${rounds}, ${build.label}`);
      const env: Record<string, string | undefined> = {
        ...process.env,
        BENCH_BUILD: build.label,
        BENCH_OUT: runsDir,
        BENCH_PANES: values.panes,
        BENCH_PLAYWRIGHT_DIR: join(out, "playwright", `${round}-${build.label}`),
      };
      if (build.dist === "") delete env["BENCH_WEB_DIST"];
      else env["BENCH_WEB_DIST"] = build.dist;
      const code = await Bun.spawn(["bunx", "playwright", "test", "-c", "bench/playwright.config.ts", "render.bench"], {
        cwd: WEB,
        env,
        stdio: ["inherit", "inherit", "inherit"],
      }).exited;
      if (code !== 0)
        throw new Error(`the render bench failed for ${build.label} in round ${round + 1} (exit ${code})`);
    });
  },
);

const runs = merging ? mergedRuns(values.merge) : readRuns(runsDir);
const sections = [`## Render bench\n\n${renderTable(runs)}`];
let regressed = false;
if (values.compare !== undefined) {
  const thresholds = JSON.parse(readFileSync(values.thresholds, "utf8")) as { limits: Thresholds };
  const baseline = runs.filter((run) => run.build === values.compare);
  const labels = new Set(runs.map((run) => run.build));
  if (!labels.delete(values.compare) || labels.size === 0)
    throw new Error("--compare needs a baseline and a candidate");
  // Timestamped files sort chronologically within each build and pane count. Require the whole series before pairing.
  const expected =
    merging && values.rounds === undefined ? baseline.filter((run) => run.panes === baseline[0]?.panes).length : rounds;
  for (const panes of new Set(baseline.map((run) => run.panes))) {
    if (baseline.filter((run) => run.panes === panes).length !== expected)
      throw new Error(`expected ${expected} rounds at ${panes} panes`);
  }
  for (const label of labels) {
    const verdict = compareRuns(
      baseline,
      runs.filter((run) => run.build === label),
      thresholds.limits,
    );
    regressed ||= verdict.regressions.length > 0;
    sections.push(
      `## ${label} against ${values.compare} (${expected} paired rounds)\n\n${renderVerdict(verdict.rows, values.compare, label)}`,
    );
  }
}
const report = sections.join("\n\n");
writeFileSync(join(out, "render-bench.json"), `${JSON.stringify(runs, null, 2)}\n`);
writeFileSync(join(out, "render-bench.md"), `${report}\n`);
console.log(report);
if (regressed) {
  console.error("render bench: a gated metric regressed past its threshold (bench/thresholds.json)");
  process.exit(1);
}
