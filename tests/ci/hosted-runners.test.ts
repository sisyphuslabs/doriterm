import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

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
allow("release", "macos-15-intel", "desktop");
allow("release", "windows-11-arm", "desktop smoke-windows");
allow("release", "ubuntu-24.04", "smoke-linux");
// Keep the signing verification toolchain and the platform baselines of the soak and performance suites.
allow("core-mirror", "macos-15", "mirror");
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

test("only documented jobs request hosted runners, including fallback expressions and matrices", () => {
  const directory = join(import.meta.dir, "../../.github/workflows");
  const unexpected: string[] = [];
  for (const file of readdirSync(directory).filter((name) => /\.ya?ml$/.test(name))) {
    const workflow = Bun.YAML.parse(readFileSync(join(directory, file), "utf8"));
    if (
      !workflow ||
      typeof workflow !== "object" ||
      !("jobs" in workflow) ||
      !workflow.jobs ||
      typeof workflow.jobs !== "object"
    ) {
      throw new Error(`Missing jobs in ${file}`);
    }
    for (const [id, job] of Object.entries(workflow.jobs)) {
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
