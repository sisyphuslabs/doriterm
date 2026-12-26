import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// #4650 / #4653: Passing --target "$GITHUB_SHA" to gh release create or edit makes GitHub's release endpoint diff
// target_commitish against the default branch and reject GITHUB_TOKEN with HTTP 403 whenever a workflow PR merged to
// dev while the release was building (cli/cli#9514). Omit --target on both tag pushes (where $TAG already points at
// $GITHUB_SHA) and workflow_dispatch (which only ever creates/refreshes an unpublished draft release).

type Step = { name?: string; run?: string };
type Workflow = { jobs: { release: { steps: Step[] } } };

const ROOT = join(import.meta.dir, "..", "..");
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function draftStepScript(): string {
  const release = Bun.YAML.parse(readFileSync(join(ROOT, ".github", "workflows", "release.yml"), "utf8")) as Workflow;
  const step = release.jobs.release.steps.find((one) => one.name === "Create or refresh the draft release");
  if (step?.run === undefined) throw new Error("Create or refresh the draft release step not found in release.yml");
  return step.run;
}

interface RunResult {
  readonly code: number;
  readonly stderr: string;
  readonly calls: readonly (readonly string[])[];
}

async function runDraftStep(options: {
  readonly eventName: "push" | "workflow_dispatch";
  readonly existingDraft: "none" | "true" | "false";
  readonly prerelease?: boolean;
}): Promise<RunResult> {
  const work = mkdtempSync(join(tmpdir(), "release-draft-target-"));
  dirs.push(work);
  const binDir = join(work, "bin");
  const runnerTemp = join(work, "temp");
  const assetsDir = join(work, "assets");
  const logFile = join(work, "gh-calls.jsonl");
  mkdirSync(binDir, { recursive: true });
  mkdirSync(runnerTemp, { recursive: true });
  mkdirSync(assetsDir, { recursive: true });
  writeFileSync(join(runnerTemp, "notes.md"), "release notes\n");
  writeFileSync(join(assetsDir, "SHA256SUMS.txt"), "abc  file\n");

  const fakeGh = `#!/usr/bin/env bun
import { appendFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(args) + "\\n");
if (args[0] === "release" && args[1] === "view" && args.includes("isDraft")) {
  const state = ${JSON.stringify(options.existingDraft)};
  if (state === "none") process.exit(1);
  console.log(state);
  process.exit(0);
}
if (args[0] === "release" && args[1] === "view" && args.includes("assets")) {
  console.log("old-asset.txt");
  process.exit(0);
}
process.exit(0);
`;
  const ghBin = join(binDir, "gh");
  writeFileSync(ghBin, fakeGh);
  chmodSync(ghBin, 0o755);

  const proc = Bun.spawn(["bash", "--noprofile", "--norc", "-e", "-o", "pipefail", "-c", draftStepScript()], {
    cwd: work,
    env: {
      PATH: `${binDir}:${process.env["PATH"] ?? ""}`,
      RUNNER_TEMP: runnerTemp,
      GITHUB_OUTPUT: join(runnerTemp, "output.txt"),
      TAG: "v0.1.122",
      GITHUB_SHA: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
      GITHUB_EVENT_NAME: options.eventName,
      PRERELEASE: options.prerelease ? "true" : "false",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
  const calls = readFileSync(logFile, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as string[]);
  return { code, stderr, calls };
}

test("tag push omits --target when creating or refreshing a draft release (#4650)", async () => {
  const created = await runDraftStep({ eventName: "push", existingDraft: "none" });
  expect(created.code).toBe(0);
  const createCall = created.calls.find((args) => args[0] === "release" && args[1] === "create");
  expect(createCall).toBeDefined();
  expect(createCall).not.toContain("--target");

  const refreshed = await runDraftStep({ eventName: "push", existingDraft: "true" });
  expect(refreshed.code).toBe(0);
  const editCall = refreshed.calls.find((args) => args[0] === "release" && args[1] === "edit");
  expect(editCall).toBeDefined();
  expect(editCall).not.toContain("--target");
});

test("workflow_dispatch also omits --target when creating or refreshing a draft release (#4653)", async () => {
  const created = await runDraftStep({ eventName: "workflow_dispatch", existingDraft: "none", prerelease: true });
  expect(created.code).toBe(0);
  const createCall = created.calls.find((args) => args[0] === "release" && args[1] === "create");
  expect(createCall).toBeDefined();
  expect(createCall).not.toContain("--target");
  expect(createCall).toContain("--prerelease");

  const refreshed = await runDraftStep({ eventName: "workflow_dispatch", existingDraft: "true" });
  expect(refreshed.code).toBe(0);
  const editCall = refreshed.calls.find((args) => args[0] === "release" && args[1] === "edit");
  expect(editCall).toBeDefined();
  expect(editCall).not.toContain("--target");
});

test("an already published release is still refused", async () => {
  const published = await runDraftStep({ eventName: "push", existingDraft: "false" });
  expect(published.code).toBe(1);
});
