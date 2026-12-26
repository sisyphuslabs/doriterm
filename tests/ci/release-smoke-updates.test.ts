import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// #3997: a release smoke launched a prerelease below the live stable; the app downloaded that stable and installed it
// over the AppImage on quit, so the next step found no file and the sandbox-on check never ran. Every smoke job keeps
// the app it tests from updating itself, so each launch runs the exact file the draft ships, whatever its version.

type Job = { env?: Record<string, string> };
type Workflow = { jobs: Record<string, Job> };

const ROOT = join(import.meta.dir, "..", "..");
const release = Bun.YAML.parse(readFileSync(join(ROOT, ".github", "workflows", "release.yml"), "utf8")) as Workflow;
const updateMode = readFileSync(join(ROOT, "apps", "desktop", "src", "main", "update-mode.ts"), "utf8");

test("the variable the smokes set is the one the app reads", () => {
  expect(updateMode).toContain('export const UPDATES_ENV = "DORITERM_UPDATES";');
  expect(updateMode).toContain('!== "off"');
});

test("every release smoke job launches its app with updates off", () => {
  const smokes = Object.entries(release.jobs).filter(([id]) => id.startsWith("smoke-"));
  expect(smokes.map(([id]) => id).toSorted()).toEqual(["smoke-linux", "smoke-mac", "smoke-mac-x64", "smoke-windows"]);
  for (const [id, job] of smokes) expect([id, job.env?.["DORITERM_UPDATES"]]).toEqual([id, "off"]);
});
