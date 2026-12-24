import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RUN_DIR } from "./run-cores.ts";
import { changesIn, decoyHome, filesIn } from "./scratch-home.ts";

const ROOT = join(import.meta.dir, "..", "..", "..", "..");
const BARE = ["test"];
const RUNNER = ["apps/host/scripts/test-run.ts"];

/** Runs a fixture as a suite of its own, started with a decoy for a home folder; what it changed there. */
async function suiteIn(command: readonly string[], fixture: string) {
  const home = decoyHome(mkdtempSync(join(tmpdir(), "dh-decoy-")));
  const before = filesIn(home);
  try {
    const suite = Bun.spawn([process.execPath, ...command, `./apps/host/src/testing/${fixture}`], {
      cwd: ROOT,
      env: { ...process.env, HOME: home, USERPROFILE: home, [RUN_DIR]: undefined },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([
      new Response(suite.stdout).text(),
      new Response(suite.stderr).text(),
      suite.exited,
    ]);
    return { output: stdout + stderr, code, changes: changesIn(home, before) };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test.each([
  ["bun test <file>", BARE],
  ["bun run test", RUNNER],
])("under %s, no test reaches the home folder of the person running it", async (_name, command) => {
  const run = await suiteIn(command, "home-reach.fixture.ts");
  expect(run.changes).toEqual([]);
  expect(run.code, run.output).toBe(0);
});

test("bun run test fails a run that created or deleted a file in the home folder it started with, and names each", async () => {
  const run = await suiteIn(RUNNER, "home-leak.fixture.ts");
  expect(run.output).toContain("1 pass");
  expect(run.output).toContain("changed the home folder it was started with: 3 files");
  const lines = run.output.split("\n").map((line) => line.trim());
  const named = (what: string, ...path: string[]) =>
    lines.some((line) => line.startsWith(`${what} `) && line.endsWith(join("decoy-home", ...path)));
  expect(named("created", "leaked")).toBe(true);
  expect(named("deleted", ".agents", "skills", "doriterm", "SKILL.md")).toBe(true);
  expect(run.code).toBe(1);
});
