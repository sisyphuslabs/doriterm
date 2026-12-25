import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { evaluate, type Value } from "./gh-expression.ts";

type Step = { name?: string; run?: string; uses?: string; with?: Record<string, unknown> };
type Job = {
  "runs-on"?: unknown;
  if?: string;
  needs?: string | string[];
  strategy?: { matrix?: unknown };
  uses?: string;
  secrets?: unknown;
  steps?: Step[];
};

const directory = join(import.meta.dir, "../../.github/workflows");
const workflows = readdirSync(directory)
  .filter((name) => /\.ya?ml$/.test(name))
  .map((file) => {
    const workflow = Bun.YAML.parse(readFileSync(join(directory, file), "utf8"));
    if (!workflow || typeof workflow !== "object" || !("jobs" in workflow) || !workflow.jobs) {
      throw new Error(`Missing jobs in ${file}`);
    }
    const on = (workflow as { on?: unknown }).on;
    const pullRequest = typeof on === "object" && on !== null && "pull_request" in on;
    return { file, pullRequest, jobs: Object.entries(workflow.jobs as Record<string, Job>) };
  });

// Public CI keeps its existing platform coverage. Exceptions belong to a job and a label, never an entire workflow.
const allowed = new Set<string>();
function allow(workflow: string, label: string, jobs: string): void {
  for (const job of jobs.split(" ")) allowed.add(`${workflow}.yml:${job}:${label}`);
}

// A fork's or an outside author's pull request and a merge group: E2B and InstaBox take only dev's own events, manual runs
// and a team member's pull request from this repository (#3832; the fork test below).
allow(
  "ci",
  "ubuntu-latest",
  "check skill-doriterm install-linux macos-scope shard-plan relay-e2e-part relay-e2e web-e2e-shard web-e2e-size-control web-e2e android desktop desktop-macos",
);
// Out-of-scope Mac jobs skip their steps on Linux.
allow("ci", "ubuntu-latest", "install-macos ios");
// Native installer, iOS SDK and both Windows architectures are separate targets from Desktop (macOS).
allow("ci", "macos-latest", "install-macos");
// Fork PRs and non-team authors must run desktop tests on a GitHub-hosted Mac.
allow("ci", "macos-latest", "desktop-macos");
allow("ci", "macos-15", "ios");
allow("windows-private-state", "windows-latest", "windows-private-state");
// The via child count test needs native Windows process and pipe semantics (#3667).
allow("via-cleanup", "windows-latest", "redial");
allow("windows-private-state", "windows-11-arm", "windows-private-state");
// The dictation addon needs MSVC, SAPI and Electron on both Windows architectures (#749).
allow("windows-dictation", "windows-2025", "addon");
allow("windows-dictation", "windows-11-arm", "addon");
// A person's installed release, updated from inside the app on every Windows and Linux package and CPU (#4743, #4744).
allow("update-check", "windows-2025", "update");
allow("update-check", "windows-11-arm", "update");
allow("update-check", "ubuntu-24.04", "update");
allow("update-check", "ubuntu-24.04-arm", "update");
allow("update-check", "windows-2025", "connect");
allow("update-check", "windows-11-arm", "connect");
allow("update-check", "ubuntu-24.04", "other-computer");
// The same update from two builds of one checkout, on a stock Linux with FUSE (#5055).
allow("update-rehearsal", "ubuntu-24.04", "update");
allow("update-rehearsal", "ubuntu-24.04-arm", "update");
// Doriterm's own herdr-core for Windows on ARM needs MSVC to build and an ARM machine to run it and its tests (#4744).
allow("core-windows-arm64", "windows-2022", "build");
allow("core-windows-arm64", "windows-11-arm", "use test");
// The public release needs Windows ARM hardware and a clean Ubuntu smoke test. Both Macs build on Apple silicon (#3846).
allow("release", "windows-11-arm", "desktop smoke-windows");
allow("release", "ubuntu-24.04", "smoke-linux");
// The x64 app is started on an Intel Mac, which only GitHub offers (#4721).
allow("release", "macos-15-intel", "smoke-mac-x64");
// The draft gathers 2.1 GB of artifacts: next to GitHub's artifact store it reads them in seconds, where a Blacksmith
// runner took over 3 minutes (#3846). It builds nothing and holds only the run's token.
allow("release", "ubuntu-latest", "release");
// Keep the signing verification toolchain and the platform baselines of the soak and performance suites.
allow("core-mirror", "macos-15", "verify");
// The scheduled upstream-core watcher verifies and signs macOS archives on a hosted Mac.
allow("core-mirror-watch", "macos-15", "check-upstream");
allow("soak", "macos-15", "host client");
allow("soak", "windows-latest", "client");
// The signed packages of a release run, each on the system it is for.
allow("app-file-commands", "macos-15", "macos");
allow("app-file-commands", "windows-2025", "windows");
allow("soak", "ubuntu-latest", "report");
allow("perf-windows", "ubuntu-24.04", "plan report");
allow("render-bench", "ubuntu-24.04", "bench relay-latency");
// Fills the render bench's caches, whose keys name its image and workspace.
allow("bench-cache", "ubuntu-24.04", "fill");
// The phone scenario smoke and nightly matrix measure on the render bench's image, so their numbers compare (#3459 M2).
allow("perf", "ubuntu-24.04", "scenarios");
// Merges the pane counts' runs into one report (no browser, no build); a fork's pull request reaches it too (#3846).
allow("render-bench", "ubuntu-latest", "report");
// Keep runner orchestration independent of the pools it manages.
allow("e2b-runners", "ubuntu-latest", "dispatch sweep");
allow("macos-rerun", "ubuntu-latest", "rerun");
allow("platform-coverage", "ubuntu-latest", "coverage");
// These public checks and web deployments use the stock Linux image, not the desktop build environment.
allow("capture-text", "ubuntu-latest", "changed-images");
allow("changelog", "ubuntu-latest", "changelog");
allow("review-evidence", "ubuntu-24.04", "review-evidence");
allow("react-doctor", "ubuntu-24.04", "react-doctor");
allow("from-zero", "ubuntu-latest", "contributor user-guide");
allow("web-e2e-engines", "ubuntu-latest", "engines");
allow("deploy-web", "ubuntu-latest", "gate check build sentry staging staging-report production cleanup-artifact");
allow("deploy-web-pr", "ubuntu-latest", "build staging staging-report cleanup-artifact");
// Jobs that hold a signing, publish or deploy key run on GitHub's runners and nothing else (#3832; the test below).
allow("release-mirror", "ubuntu-latest", "mirror");
allow("release-channel", "ubuntu-latest", "channel");
allow("core-mirror", "ubuntu-latest", "mirror");
allow("release", "ubuntu-latest", "sentry sign homebrew");
allow("deploy-get", "ubuntu-latest", "staging production");
allow("deploy-landing", "ubuntu-latest", "staging production");
// A Linux signer cannot build the dmg, which is made from the stapled app on macOS; Apple silicon signs both faster.
allow("release", "macos-15", "sign-mac-arm64 sign-mac-x64");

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
  "HOMEBREW_TAP_APP_PRIVATE_KEY",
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
const pending = new Map<string, string>([]);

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

// The repository is public (#3832): a fork's pull request runs on GitHub's runners, never on a self-hosted, InstaBox,
// E2B or Blacksmith machine, whatever the repository variables say and whatever a job's needs report. Each job a fork's
// ready pull request reaches is evaluated with every variable and every output of its needs set to "on" and "true".
const HOSTED = /^(?:ubuntu|macos|windows)-[\w.-]+$/;
const answering = (value: Value): Value => new Proxy({}, { get: () => value }) as Value;
function forkRunners(job: Job): Value[] {
  const needs = typeof job.needs === "string" ? [job.needs] : (job.needs ?? []);
  const contexts = (matrix: Value): Record<string, Value> => ({
    github: {
      event_name: "pull_request",
      ref: "refs/pull/7/merge",
      repository: "sisyphuslabs/doriterm",
      run_id: 1,
      run_attempt: 1,
      event: {
        pull_request: {
          draft: false,
          author_association: "MEMBER",
          head: { repo: { full_name: "someone/doriterm" } },
          labels: [{ name: "deploy-staging" }],
        },
      },
    },
    vars: answering("on"),
    needs: Object.fromEntries(needs.map((id) => [id, { result: "success", outputs: answering("true") }])),
    matrix,
  });
  if (job.if !== undefined && !evaluate(job.if, { contexts: contexts({}), status: "success" })) return [];
  const matrix = job.strategy?.matrix as { include?: Value[] } | undefined;
  const rows: Value[] = matrix?.include ?? [matrix === undefined ? {} : answering(1)];
  return rows.map((row) => {
    const runsOn = job["runs-on"];
    return typeof runsOn === "string" && runsOn.includes("${{")
      ? evaluate(runsOn, { contexts: contexts(row) })
      : (runsOn as Value);
  });
}

test("a fork's pull request never reaches a runner that is not GitHub's", () => {
  const reached: string[] = [];
  const problems: string[] = [];
  for (const { file, pullRequest, jobs } of workflows) {
    if (!pullRequest) continue;
    for (const [id, job] of jobs) {
      if (job.uses !== undefined) continue;
      for (const runner of forkRunners(job)) {
        reached.push(`${file}:${id}`);
        if (typeof runner !== "string" || !HOSTED.test(runner))
          problems.push(`${file}:${id} -> ${JSON.stringify(runner)}`);
      }
    }
  }
  expect(problems).toEqual([]);
  // Check and the Web e2e shards are among the jobs evaluated, so the test cannot pass by reaching nothing (Relay e2e
  // needs the private relay checkout, which a fork's pull request never gets).
  expect(reached).toEqual(expect.arrayContaining(["ci.yml:check", "ci.yml:web-e2e-shard", "ci.yml:desktop"]));
});
