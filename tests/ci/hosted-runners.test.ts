import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

type Step = { name?: string; run?: string; uses?: string; with?: Record<string, unknown> };
type Job = { "runs-on"?: unknown; strategy?: { matrix?: unknown }; uses?: string; secrets?: unknown; steps?: Step[] };

const directory = join(import.meta.dir, "../../.github/workflows");
const workflows = readdirSync(directory)
  .filter((name) => /\.ya?ml$/.test(name))
  .map((file) => {
    const workflow = Bun.YAML.parse(readFileSync(join(directory, file), "utf8"));
    if (!workflow || typeof workflow !== "object" || !("jobs" in workflow) || !workflow.jobs) {
      throw new Error(`Missing jobs in ${file}`);
    }
    return { file, jobs: Object.entries(workflow.jobs as Record<string, Job>) };
  });

// Public CI keeps its existing platform coverage. Exceptions belong to a job and a label, never an entire workflow.
const allowed = new Set<string>();
function allow(workflow: string, label: string, jobs: string): void {
  for (const job of jobs.split(" ")) allowed.add(`${workflow}.yml:${job}:${label}`);
}

// Public PRs and retries have no E2B dispatcher (#3687); out-of-scope Mac jobs report their result on Linux.
allow(
  "ci",
  "ubuntu-latest",
  "check skill-doriterm-ultimate install-linux macos-scope install-macos shard-plan relay-e2e-part relay-e2e web-e2e-shard web-e2e android ios desktop desktop-macos",
);
// Native installer, iOS SDK and both Windows architectures are separate targets from Desktop (macOS).
allow("ci", "macos-latest", "install-macos");
// Fork PRs and non-team authors must run desktop tests on a GitHub-hosted Mac.
allow("ci", "macos-latest", "desktop-macos");
allow("ci", "macos-15", "ios");
allow("ci", "windows-latest", "windows-private-state");
allow("ci", "windows-11-arm", "windows-private-state");
// The public release needs Intel Mac and Windows ARM hardware, and a clean Ubuntu smoke test.
allow("release", "macos-15-intel", "desktop-mac-x64");
allow("release", "windows-11-arm", "desktop smoke-windows");
allow("release", "ubuntu-24.04", "smoke-linux");
// Keep the signing verification toolchain and the platform baselines of the soak and performance suites.
allow("core-mirror", "macos-15", "verify");
allow("soak", "macos-15", "host client");
allow("soak", "windows-latest", "client");
allow("soak", "ubuntu-latest", "report");
allow("perf-windows", "ubuntu-24.04", "plan report");
allow("render-bench", "ubuntu-24.04", "bench relay-latency");
// Keep runner orchestration independent of the pools it manages.
allow("e2b-runners", "ubuntu-latest", "dispatch sweep");
allow("macos-rerun", "ubuntu-latest", "rerun");
// These public checks and web deployments use the stock Linux image, not the desktop build environment.
allow("capture-text", "ubuntu-latest", "changed-images");
allow("changelog", "ubuntu-latest", "changelog");
allow("from-zero", "ubuntu-latest", "contributor user-guide");
allow("web-e2e-engines", "ubuntu-latest", "engines");
allow("deploy-web", "ubuntu-latest", "gate check build staging staging-report production cleanup-artifact");
allow("deploy-web-pr", "ubuntu-latest", "build staging staging-report cleanup-artifact");
// Jobs that hold a signing, publish or deploy key run on GitHub's runners and nothing else (#3832; the test below).
allow("release-mirror", "ubuntu-latest", "mirror");
allow("release-channel", "ubuntu-latest", "channel");
allow("core-mirror", "ubuntu-latest", "mirror");
allow("release", "ubuntu-latest", "sentry sign");
// A Linux signer cannot build the dmg, which is made from the stapled app on macOS; Intel so the signed x64 host runs.
allow("release", "macos-15", "sign-mac-arm64");
allow("release", "macos-15-intel", "sign-mac-x64");

test("only documented jobs request hosted runners, including fallback expressions and matrices", () => {
  const unexpected: string[] = [];
  for (const { file, jobs } of workflows) {
    for (const [id, job] of jobs) {
      const selection = JSON.stringify([job["runs-on"], job.strategy?.matrix]);
      // Ignore vendor-prefixed images and references such as needs.macos-scope.outputs.desktop.
      for (const [, label] of selection.matchAll(/(?:^|[^.\w-])((?:ubuntu|macos|windows)-[\w.-]+)/gi)) {
        const key = `${file}:${id}:${label}`;
        if (!allowed.has(key)) unexpected.push(key);
      }
    }
  }
  expect(unexpected).toEqual([]);
});

// The credentials that sign, publish or deploy (#3832). A job that names one runs on a GitHub-hosted runner picked by a
// plain label (never an expression, a matrix or a self-hosted, Blacksmith, InstaBox or E2B label), and does only the
// key's work: no whole-repository install, no build, no test suite. Tokens that only read (the private relay checkout)
// or only drive runner orchestration (e2b-runners.yml) are not on this list.
const KEYS = [
  "CSC_LINK",
  "CSC_KEY_PASSWORD",
  "APPLE_API_KEY",
  "APPLE_API_KEY_ID",
  "APPLE_API_ISSUER",
  "RELEASE_SIGNING_KEY",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "CLOUDFLARE_API_TOKEN",
  "SENTRY_AUTH_TOKEN",
];
const HOSTED_LABEL = /^(?:ubuntu|macos|windows)-[\w.-]+$/;
// The one install a key job may run: the lockfile's versions of one workspace's dependencies, without install scripts.
const MINIMAL_INSTALL = /^bun install --frozen-lockfile --ignore-scripts --filter @doriface\/[a-z-]+$/;
// Commands that build, test or install the repository.
const COMPUTE = [
  /\bbun install\b.*/,
  /\b(?:npm|pnpm|yarn) (?:ci|install|test|run)\b.*/,
  /\bbun (?:test|run)\b.*/,
  /\bbunx? (?:playwright|vitest|tsc|vite)\b.*/,
  /\belectron-builder\b.*/,
  /\bcargo (?:build|test)\b.*/,
];
// A key job's compute command that is part of the key's work, with the reason. Key: `<file>:<job>:<command fragment>`.
const keyJobCompute = new Map<string, string>([
  // Packaging the build job's prebuilt inputs is how electron-builder signs, notarizes and builds the dmg and the zip.
  ["release.yml:sign-mac-arm64:electron-builder", "signs and packages the prebuilt inputs"],
  ["release.yml:sign-mac-x64:electron-builder", "signs and packages the prebuilt inputs"],
]);
// Key jobs still on a build runner, each removed by the pull request that moves it (#3832).
const pending = new Map<string, string>([
  ["deploy-web.yml:build", "#3832 deploy workflows"],
  ["deploy-web.yml:staging", "#3832 deploy workflows"],
  ["deploy-web.yml:production", "#3832 deploy workflows"],
  ["deploy-get.yml:staging", "#3832 deploy workflows"],
  ["deploy-get.yml:production", "#3832 deploy workflows"],
  ["deploy-landing.yml:staging", "#3832 deploy workflows"],
  ["deploy-landing.yml:production", "#3832 deploy workflows"],
]);

function keyJobProblems(): string[] {
  const problems: string[] = [];
  for (const { file, jobs } of workflows) {
    for (const [id, job] of jobs) {
      const text = JSON.stringify(job);
      const keys = KEYS.filter((key) => new RegExp(`secrets\\.${key}\\b`).test(text));
      if (keys.length === 0) continue;
      const where = `${file}:${id}`;
      if (pending.has(where)) continue;
      const runsOn = job["runs-on"];
      if (typeof runsOn !== "string" || !HOSTED_LABEL.test(runsOn))
        problems.push(`${where} holds ${keys.join(", ")} on runs-on ${JSON.stringify(runsOn)}`);
      for (const step of job.steps ?? []) {
        for (const line of (step.run ?? "").split("\n").map((part) => part.trim())) {
          if (MINIMAL_INSTALL.test(line)) continue;
          for (const pattern of COMPUTE) {
            const command = pattern.exec(line)?.[0];
            if (command === undefined) continue;
            const allowedHere = [...keyJobCompute.keys()].some(
              (entry) => entry.startsWith(`${where}:`) && command.includes(entry.slice(where.length + 1)),
            );
            if (!allowedHere) problems.push(`${where} holds ${keys.join(", ")} and runs \`${command}\``);
          }
        }
      }
    }
  }
  return problems;
}

test("signing, publish and deploy keys live only in minimal jobs on GitHub-hosted runners", () => {
  expect(keyJobProblems()).toEqual([]);
});

test("the pending list names only jobs that still hold a key, so a moved job cannot keep its exception", () => {
  const holders = new Set(
    workflows.flatMap(({ file, jobs }) =>
      jobs
        .filter(([, job]) => KEYS.some((key) => new RegExp(`secrets\\.${key}\\b`).test(JSON.stringify(job))))
        .map(([id]) => `${file}:${id}`),
    ),
  );
  expect([...pending.keys()].filter((where) => !holders.has(where))).toEqual([]);
});
