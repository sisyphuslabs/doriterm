/**
 * Runs CONTRIBUTING.md's "From zero" path the way a new contributor would, on a machine that has none of this
 * repository's tools (#672): every fenced block tagged `sh from-zero` runs in order, in one bash, in an empty directory,
 * with a HOME of its own and an environment that carries no secret, no git credential and no token.
 *
 *   bun tests/ci/from-zero.ts [CONTRIBUTING.md]
 *
 * The guide clones the public repository; to test the commit under test, the run then moves that clone to
 * `FROM_ZERO_REV` with an anonymous fetch from the same public URL. Nothing else is added to what the guide says.
 * The run fails when a step fails, when bun or hc were already there before the guide installed them (so the run would
 * not prove the guide installs them), and when `bun run check` did not say, in its one line, why the private relay suites
 * did not run. A failure's one error line names the step, how long it ran and the tests Playwright listed as failed, and a
 * step that prints nothing for SILENCE_MS is stopped as hung instead of riding out the job's limit (#3541).
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The info string that marks a block of the guide as a step this run executes. */
export const STEP_TAG = "sh from-zero";

/** The guide's clone line; the run moves the clone to the commit under test right after the block that holds it. */
export const CLONE_LINE = "git clone https://github.com/sisyphuslabs/doriterm.git";

/** What `bun run test` prints, on one line, when the private relay suites in tests/relay did not run. */
export const RELAY_NOTICE = "tests/relay skipped: ";

/**
 * The PATH of a stock Linux install. /usr/local and /opt are left out: on a CI image they hold preinstalled toolchains
 * (Node among them) that a new contributor's machine does not have.
 */
export const SYSTEM_PATH = "/usr/sbin:/usr/bin:/sbin:/bin";

const PASSED = ["USER", "LANG", "TERM"] as const;

/** How long a step may print nothing before it counts as hung. The slowest step, the browser suite, prints every test. */
export const SILENCE_MS = 10 * 60_000;

const GROUP = /^::group::from zero, (step \d+ of \d+: .*)$/;
/** A test in Playwright's closing list of failures: `  1) [chromium] › e2e/spec.e2e.ts:45:1 › title`. */
const FAILED_TEST = /^\s+\d+\) \[[\w-]+\] › (.+?)\s*$/;

export type GuideRun = { readonly code: number; readonly output: string; readonly hung: boolean };

/** The error line of a failed run: the step its output opened last, how long the run took, and the failed tests. */
export function failure(run: GuideRun, seconds: number, silenceMs = SILENCE_MS): string {
  let step = "before its first step";
  const failed = new Set<string>();
  for (const line of run.output.split("\n")) {
    step = GROUP.exec(line)?.[1] ?? step;
    const test = FAILED_TEST.exec(line)?.[1];
    if (test !== undefined) failed.add(test);
  }
  const took = `${Math.round(seconds / 60)} min`;
  if (run.hung)
    return `from zero ${step} printed nothing for ${silenceMs / 1000} s and was stopped as hung (${took} in)`;
  const tests = failed.size === 0 ? "" : `; failed: ${[...failed].join("; ")}`;
  return `from zero ${step} failed (exit ${run.code}) after ${took}${tests}`;
}

/** The fenced blocks tagged `sh from-zero`, in order, without their fences. */
export function guideSteps(markdown: string): string[] {
  const steps: string[] = [];
  let open: string[] | undefined;
  for (const line of markdown.split("\n")) {
    if (open === undefined) {
      if (line.trim() === "```" + STEP_TAG) open = [];
    } else if (line.trim() === "```") {
      steps.push(open.join("\n"));
      open = undefined;
    } else {
      open.push(line);
    }
  }
  if (open !== undefined) throw new Error("a `sh from-zero` block is never closed");
  return steps;
}

/** The environment the guide runs in: a fresh HOME, a stock PATH, no git credential and nothing else of the runner's. */
export function guideEnv(home: string, runner: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of PASSED) {
    const value = runner[name];
    if (value !== undefined) env[name] = value;
  }
  return {
    ...env,
    HOME: home,
    PATH: SYSTEM_PATH,
    // No system git config (a CI image may carry credential helpers there) and no prompt for a password: a step that
    // needs a credential fails instead of waiting.
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
  };
}

const firstLine = (step: string): string => step.split("\n").find((line) => line.trim() !== "") ?? "";

/** One bash script: every step in order, the move to `rev` right after the clone step, each step in its own log group. */
export function guideScript(steps: readonly string[], rev: string): string {
  if (!/^[0-9a-f]{40}$/.test(rev)) throw new Error(`FROM_ZERO_REV must be a full commit id, got '${rev}'`);
  const clone = steps.findIndex((step) => step.includes(CLONE_LINE));
  if (clone === -1) throw new Error(`no step clones the repository with '${CLONE_LINE}'`);
  const cloneStep = steps[clone]?.trimEnd() ?? "";
  if (!cloneStep.endsWith("cd doriterm")) throw new Error("the clone step must end in the clone: `cd doriterm`");
  const lines = ["set -euo pipefail"];
  steps.forEach((step, index) => {
    lines.push(
      `echo "::group::from zero, step ${index + 1} of ${steps.length}: ${firstLine(step).replace(/["$`\\]/g, "\\$&")}"`,
    );
    lines.push(step);
    lines.push('echo "::endgroup::"');
    if (index === clone) {
      lines.push(`echo "from zero: moving the clone to the commit under test, ${rev}"`);
      lines.push(`git fetch --quiet --depth=1 origin ${rev}`);
      lines.push("git checkout --quiet --detach FETCH_HEAD");
    }
  });
  return `${lines.join("\n")}\n`;
}

/**
 * Runs `argv`, echoing its output. When it prints nothing for `silenceMs` the run is stopped: the shell is killed and its
 * output is no longer waited on, so a step's child that still holds the pipe (a browser, a server) cannot keep the run
 * going. The runner ends what such a child leaves when the job ends.
 */
export async function runGuide(
  argv: readonly string[],
  cwd: string,
  env: Record<string, string>,
  silenceMs = SILENCE_MS,
): Promise<GuideRun> {
  const proc = Bun.spawn([...argv], { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const readers = [proc.stdout.getReader(), proc.stderr.getReader()] as const;
  let output = "";
  let hung = false;
  let silence: ReturnType<typeof setTimeout> | undefined;
  const heard = () => {
    clearTimeout(silence);
    silence = setTimeout(() => {
      hung = true;
      proc.kill("SIGKILL");
      for (const reader of readers) void reader.cancel();
    }, silenceMs);
  };
  const drain = async (reader: (typeof readers)[number], sink: NodeJS.WriteStream) => {
    const decoder = new TextDecoder();
    // Each stream keeps its own unfinished line, so the two streams only ever interleave at line boundaries and a
    // `::group::` marker always starts a line of `output`.
    let partial = "";
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- one chunk after another, as the step prints them
      const { done, value } = await reader.read();
      if (done) break;
      sink.write(value);
      partial += decoder.decode(value, { stream: true });
      const end = partial.lastIndexOf("\n") + 1;
      output += partial.slice(0, end);
      partial = partial.slice(end);
      heard();
    }
    partial += decoder.decode();
    if (partial !== "") output += `${partial}\n`;
  };
  heard();
  await Promise.all([drain(readers[0], process.stdout), drain(readers[1], process.stderr)]);
  const code = await proc.exited;
  clearTimeout(silence);
  return { code, output, hung };
}

async function main(guide: string): Promise<number> {
  const rev = process.env["FROM_ZERO_REV"] ?? "";
  const steps = guideSteps(readFileSync(guide, "utf8"));
  const script = guideScript(steps, rev);
  const base = mkdtempSync(join(process.env["RUNNER_TEMP"] ?? tmpdir(), "from-zero-"));
  const home = mkdtempSync(join(base, "home-"));
  const work = mkdtempSync(join(base, "work-"));
  const scriptPath = join(base, "guide.sh");
  writeFileSync(scriptPath, script);
  const env = guideEnv(home, process.env);
  console.log(`from zero: ${steps.length} steps from ${guide}, in ${work}, HOME=${home}, PATH=${SYSTEM_PATH}`);

  const already = await runGuide(["bash", "-c", "command -v bun || command -v hc"], work, env);
  if (already.code === 0) {
    console.error(
      "::error::bun or hc is already on the guide's PATH, so this run cannot show the guide installs them.",
    );
    return 1;
  }
  const started = Date.now();
  const guideRun = await runGuide(["bash", scriptPath], work, env);
  if (guideRun.code !== 0 || guideRun.hung) {
    console.error(`::error::${failure(guideRun, (Date.now() - started) / 1000)}`);
    return guideRun.code === 0 ? 1 : guideRun.code;
  }
  const notice = guideRun.output.split("\n").find((line) => line.startsWith(RELAY_NOTICE));
  if (notice === undefined) {
    console.error(
      `::error::bun run check never printed '${RELAY_NOTICE}…', the line that says why tests/relay did not run.`,
    );
    return 1;
  }
  console.log(`from zero: every step passed with nothing private; the relay suites said: ${notice}`);
  return 0;
}

if (import.meta.main) process.exitCode = await main(process.argv[2] ?? "CONTRIBUTING.md");
