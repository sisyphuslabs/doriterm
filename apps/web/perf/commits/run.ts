#!/usr/bin/env bun
/**
 * `bun run perf:commits`: two commits against each other on every ranked path (#4554), on one Linux machine.
 *
 *   bun perf/commits/run.ts --before REF --after REF --out DIR [--short] [--max-load N] [--beside NAME ...]
 *
 * Every round measures three builds in turn: `before`, `after`, and `after` again, whose difference is the noise; the
 * order turns round by round. verdict.ts holds the rule for a difference that counts. A round starts only on a quiet
 * machine, and one that a process named by --beside (default: a GitHub runner's job) ran next to is run again.
 *
 * The tests are this checkout's for both commits, and the web steps run both pages against this checkout's host: they
 * compare the page. The desktop and host steps run each commit's own host.
 *
 * Everything runs in a scratch home. A run that was stopped goes on with the same --out: finished rounds are kept.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { initialGraph, KB } from "../bundle-budget.ts";
import { type Build, buildBoth, removeTrees } from "./builds.ts";
import { quietRound, type RoundRules } from "./rounds.ts";
import { type Arm, makeDir, type Step, stepsOf } from "./steps.ts";
import { renderRounds, type Round, TABLE_HEAD } from "./verdict.ts";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    before: { type: "string" },
    after: { type: "string" },
    out: { type: "string" },
    short: { type: "boolean", default: false },
    "max-load": { type: "string", default: String(availableParallelism() / 2) },
    beside: { type: "string", multiple: true, default: ["Runner.Worker"] },
  },
});
if (values.before === undefined || values.after === undefined || values.out === undefined)
  throw new Error("usage: bun perf/commits/run.ts --before REF --after REF --out DIR [--short]");
const maxLoad = Number(values["max-load"]);
if (!(maxLoad > 0)) throw new Error(`--max-load must be a positive number, got ${values["max-load"]}`);

const out = makeDir(resolve(values.out));
const { before, after } = await buildBoth(values.before, values.after, out);

/** Rounds of other commits, or of a short trial, are never taken for this run's. */
const results = makeDir(
  out,
  [values.short ? "short" : "full", before.sha.slice(0, 9), after.sha.slice(0, 9)].join("-"),
);
const rules: RoundRules = { maxLoad, beside: values.beside, log: join(results, "rounds.jsonl") };

/** Every later child finds the tools of the real home from the scratch one. */
function enterScratchHome(): string {
  const scratch = mkdtempSync(join(tmpdir(), "perf-commits-"));
  const home = process.env["HOME"] ?? "";
  const hc = process.env["HC_BIN"] ?? Bun.which("hc");
  if (hc === null) throw new Error("hc is not on PATH; set HC_BIN");
  process.env["HC_BIN"] = hc;
  process.env["PLAYWRIGHT_BROWSERS_PATH"] ??= join(home, ".cache", "ms-playwright");
  process.env["HOME"] = makeDir(scratch, "home");
  process.env["TMPDIR"] = makeDir(scratch, "tmp");
  delete process.env["OMO_CODING_AGENT_DIR"];
  return scratch;
}

const scratch = enterScratchHome();
const arm = (side: Arm["side"], build: Build): Arm => ({ side, build });
const arms = [arm("before", before), arm("after", after), arm("again", after)];

async function runStep(step: Step): Promise<{ readonly rows: string[]; readonly failure?: string }> {
  const rounds: Round[] = [];
  try {
    for (let round = 0; round < step.rounds; round += 1) {
      const dir = makeDir(results, step.name, String(round));
      const kept = join(dir, "round.json");
      if (!existsSync(kept)) {
        const order = round % 2 === 0 ? arms : arms.toReversed();
        console.log(`${step.name}: round ${round + 1} of ${step.rounds}`);
        // oxlint-disable-next-line no-await-in-loop -- one round at a time has the machine to itself
        const measured = await quietRound(`${step.name} ${round + 1}`, rules, () => step.run(order, dir, scratch));
        writeFileSync(kept, `${JSON.stringify(measured)}\n`);
      }
      rounds.push(JSON.parse(readFileSync(kept, "utf8")) as Round);
    }
    return { rows: renderRounds(rounds) };
  } catch (error) {
    console.error(`${step.name}: ${String(error)}`);
    return { rows: renderRounds(rounds), failure: `${step.name}: ${String(error)}` };
  }
}

const gzipKB = (build: Build): string =>
  (initialGraph(build.dist).reduce((sum, file) => sum + file.gzip, 0) / KB).toFixed(1);

try {
  const measured = await Array.fromAsync(stepsOf(values.short), runStep);
  const disturbed = readFileSync(rules.log, "utf8")
    .trim()
    .split("\n")
    .filter((line) => !line.includes('"beside":[]') || line.includes('"failure"'));
  const failures = measured.flatMap(({ failure }) => failure ?? []);
  const report = [
    `# ${before.sha.slice(0, 9)} against ${after.sha.slice(0, 9)}`,
    ...(values.short ? ["A short trial: these numbers do not count."] : []),
    [...TABLE_HEAD, ...measured.flatMap(({ rows }) => rows)].join("\n"),
    `Startup bundle, gzip, exact: ${gzipKB(before)} KB before, ${gzipKB(after)} KB after.`,
    ...(failures.length > 0 ? [`## Not measured in full\n\n${failures.map((line) => `- ${line}`).join("\n")}`] : []),
    ...(disturbed.length > 0
      ? [`## Disturbed or failed attempts\n\n${disturbed.map((line) => `- ${line}`).join("\n")}`]
      : []),
  ].join("\n\n");
  writeFileSync(join(results, "report.md"), `${report}\n`);
  console.log(report);
  if (failures.length > 0) process.exitCode = 1;
  else if (!values.short) await removeTrees(out);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
