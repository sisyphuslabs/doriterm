import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "..", "cli.ts");
const PRINT_HOME = ["-p", 'require("node:os").homedir()'];
const { HOME: scratch, USERPROFILE: _, ...homeless } = process.env;

/** Run by scratch-home.hc.test.ts: every way a test has to the home folder it was started with. */
test("writes into the home folder from this process, and from the CLI", () => {
  writeFileSync(join(homedir(), "reached"), "");
  expect(Bun.spawnSync([process.execPath, CLI, "skill", "install"]).exitCode).toBe(0);
});

test.each([
  ["leaves HOME out", homeless],
  ["says HOME is undefined", { ...homeless, HOME: undefined, USERPROFILE: undefined }],
  ["says HOME is empty", { ...homeless, HOME: "", USERPROFILE: "" }],
])("a child whose env %s gets the scratch home, not the account's", (_name, env) => {
  const child = Bun.spawnSync([process.execPath, ...PRINT_HOME], { env, stdout: "pipe" });
  expect(child.stdout.toString().trim()).toBe(String(scratch));
  expect(spawnSync(process.execPath, PRINT_HOME, { env }).stdout.toString().trim()).toBe(String(scratch));
});

test("with HOME cleared in this process, it and its children keep the scratch home", () => {
  process.env["HOME"] = "";
  try {
    expect(homedir()).toBe(String(scratch));
    const child = Bun.spawnSync([process.execPath, ...PRINT_HOME], { stdout: "pipe" });
    expect(child.stdout.toString().trim()).toBe(String(scratch));
  } finally {
    process.env["HOME"] = scratch;
  }
});
