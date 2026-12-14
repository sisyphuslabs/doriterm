#!/usr/bin/env bun
/**
 * `bun run perf`: the scenario harness (#3459 M1) base against candidate, interleaved on one box.
 *
 *   bun perf/run.ts --ref base=origin/dev --ref candidate=HEAD [--build LABEL=WEB_DIST ...] [--rounds 5]
 *                   [--project chromium-phone --project webkit-phone] [--grep REGEX] [--out DIR]
 *                   [--compare base] [--budgets perf/budgets.json]
 *
 * --ref builds the web app at a git ref (perf/build-ref.ts); --build serves a prebuilt one. Two labels of the same dist
 * are an A/A run. Every round runs each build once, in an order that alternates round by round (AB, BA, ...), so drift on
 * the box falls on both. --compare checks every other build's medians against the named one with the gates in
 * budgets.json and exits 1 on a regression. Runs, table and verdict land in the out dir (perf.json, perf.md).
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildRef } from "./build-ref.ts";
import { compareRuns, type Gates, renderRuns, renderVerdict } from "./compare.ts";
import type { ScenarioRun } from "./measure.ts";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    ref: { type: "string", multiple: true, default: [] },
    build: { type: "string", multiple: true, default: [] },
    rounds: { type: "string", default: "5" },
    project: { type: "string", multiple: true, default: ["chromium-phone"] },
    grep: { type: "string" },
    out: { type: "string", default: "perf-out" },
    compare: { type: "string" },
    budgets: { type: "string", default: join(import.meta.dir, "budgets.json") },
  },
});

const WEB = join(import.meta.dir, "..");
const out = resolve(values.out);
const rounds = Number(values.rounds);
if (!Number.isInteger(rounds) || rounds < 1)
  throw new Error(`--rounds must be a positive integer, got ${values.rounds}`);
const pair = (spec: string, flag: string): [string, string] => {
  const at = spec.indexOf("=");
  if (at <= 0) throw new Error(`${flag} takes LABEL=VALUE, got ${spec}`);
  return [spec.slice(0, at), spec.slice(at + 1)];
};
// Every label is checked before anything is built or run: a label names files (runs/<label>-...json), so it is unique
// and path-safe, and --compare names one of them.
const refs = values.ref.map((spec) => pair(spec, "--ref"));
const prebuilt = values.build.map((spec) => pair(spec, "--build"));
const labels = [...refs, ...prebuilt].map(([label]) => label);
if (labels.length === 0) throw new Error("name at least one build: --ref LABEL=GITREF or --build LABEL=WEB_DIST");
for (const label of labels)
  if (!/^[\w.-]+$/.test(label)) throw new Error(`build label ${JSON.stringify(label)} must match [A-Za-z0-9_.-]+`);
const repeated = labels.filter((label, at) => labels.indexOf(label) !== at);
if (repeated.length > 0) throw new Error(`build labels must be unique; repeated: ${[...new Set(repeated)].join(", ")}`);
if (values.compare !== undefined && !labels.includes(values.compare))
  throw new Error(`--compare ${values.compare} names no build (builds: ${labels.join(", ")})`);

mkdirSync(out, { recursive: true });
const builds: { label: string; dist: string }[] = [];
for (const [label, ref] of refs) {
  // oxlint-disable-next-line no-await-in-loop -- one build at a time: two would share the box
  builds.push({ label, dist: await buildRef(label, ref, out) });
}
for (const [label, dist] of prebuilt) builds.push({ label, dist: resolve(dist) });

const runsDir = join(out, "runs");
rmSync(runsDir, { recursive: true, force: true });
mkdirSync(runsDir, { recursive: true });
// A failed round is reported at the end instead of ending the run: its scenarios that did finish still count, and the
// other rounds are not thrown away. Any failure still makes the run exit 1.
const failures: string[] = [];
for (let round = 0; round < rounds; round += 1) {
  const order = round % 2 === 0 ? builds : builds.toReversed();
  for (const build of order) {
    console.log(`perf: round ${round + 1}/${rounds}, ${build.label}`);
    const grep = values.grep === undefined ? [] : ["--grep", values.grep];
    const projects = values.project.flatMap((project) => ["--project", project]);
    // oxlint-disable-next-line no-await-in-loop -- runs are sequential: two at once would share the machine
    const code = await Bun.spawn(
      ["bunx", "playwright", "test", "-c", "perf/playwright.config.ts", ...projects, ...grep],
      {
        cwd: WEB,
        env: {
          ...process.env,
          PERF_BUILD: build.label,
          PERF_ROUND: String(round),
          PERF_OUT: runsDir,
          PERF_WEB_DIST: build.dist,
          PERF_PLAYWRIGHT_DIR: join(out, "playwright", `${round}-${build.label}`),
        },
        stdio: ["inherit", "inherit", "inherit"],
      },
    ).exited;
    if (code !== 0) failures.push(`${build.label} round ${round + 1} (exit ${code})`);
  }
}

const runs = readdirSync(runsDir)
  .filter((name) => name.endsWith(".json"))
  .toSorted()
  .map((name) => JSON.parse(readFileSync(join(runsDir, name), "utf8")) as ScenarioRun);
// The runs are on disk before any comparison, so a comparison that cannot be made never loses them.
writeFileSync(join(out, "perf.json"), `${JSON.stringify(runs, null, 2)}\n`);
const sections = [`## Scenario runs\n\n${renderRuns(runs)}`];
let regressed = false;
if (values.compare !== undefined) {
  const { gates = {} } = JSON.parse(readFileSync(values.budgets, "utf8")) as { gates?: Gates };
  const baseline = runs.filter((run) => run.build === values.compare);
  for (const label of new Set(runs.map((run) => run.build).filter((build) => build !== values.compare))) {
    const verdict = compareRuns(
      baseline,
      runs.filter((run) => run.build === label),
      gates,
    );
    regressed ||= verdict.regressions.length > 0;
    for (const unmatched of verdict.unmatched)
      failures.push(`${label}: ${unmatched} has no ${values.compare} run to compare with`);
    sections.push(
      `## ${label} against ${values.compare} (medians of ${rounds} rounds)\n\n${renderVerdict(verdict.rows, values.compare, label)}`,
    );
  }
}
if (failures.length > 0) sections.push(`## Failed rounds\n\n${failures.map((line) => `- ${line}`).join("\n")}`);
const report = sections.join("\n\n");
writeFileSync(join(out, "perf.md"), `${report}\n`);
console.log(report);
if (failures.length > 0) {
  console.error(`perf: ${failures.length} failure(s): ${failures.join("; ")}`);
  process.exit(1);
}
if (regressed) {
  console.error("perf: a gated metric regressed past its limit (perf/budgets.json gates)");
  process.exit(1);
}
