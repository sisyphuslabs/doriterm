import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changesIn, decoyHome, filesIn } from "../../host/src/testing/scratch-home.ts";
import { compileArgs, compileHost, nativeTarget, resolveTargets } from "../scripts/build-host.ts";

const accepted = "expected all or one of mac-arm64, mac-x64, linux-x64, linux-arm64, win-x64, win-arm64";

const dir = mkdtempSync(join(tmpdir(), "build-host-"));

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

// A host without a target of its own is a message and exit 2, not an uncaught throw (#1130).
test("no argument on a host the build does not know is refused with the accepted targets (#1130)", () => {
  expect(resolveTargets([], "freebsd", "x64")).toEqual({ error: `unknown host target freebsd-x64; ${accepted}` });
});

test("no argument names this host's target, and all names every target the build packages", () => {
  expect(resolveTargets([], "darwin", "arm64")).toEqual({ names: ["mac-arm64"] });
  expect(resolveTargets(["all"], "darwin", "arm64")).toEqual({
    names: ["mac-arm64", "mac-x64", "linux-x64", "linux-arm64", "win-x64", "win-arm64"],
  });
});

test("a name the build does not know is refused, naming it (#1130)", () => {
  expect(resolveTargets(["freebsd-x64"])).toEqual({ error: `unknown host target freebsd-x64; ${accepted}` });
});

test("an unknown target on the command line prints the accepted targets and exits 2 (#1130)", () => {
  const script = join(import.meta.dir, "..", "scripts", "build-host.ts");
  const run = Bun.spawnSync([process.execPath, script, "freebsd-x64"], { stdout: "pipe", stderr: "pipe" });
  expect({ code: run.exitCode, stderr: run.stderr.toString().trim() }).toEqual({
    code: 2,
    stderr: `unknown host target freebsd-x64; ${accepted}`,
  });
});

const envRead = (key: string): string => `process.env["${key}"] ?? null`;

// The app starts the host in the home folder; a .env or bunfig.toml there must not reach the host's environment (#2347).
test("a binary built with the host's arguments ignores a .env and bunfig.toml in its working folder (#2347)", async () => {
  const probe = join(dir, "env-probe.ts");
  writeFileSync(
    probe,
    `console.log(JSON.stringify({ dotenv: ${envRead("DORITERM_2347_DOTENV")}, bunfig: ${envRead("DORITERM_2347_BUNFIG")} }));\n`,
  );
  const outfile = join(dir, "env-probe");
  const build = Bun.spawnSync([process.execPath, ...compileArgs(nativeTarget(), outfile, undefined, undefined, probe)]);
  expect(build.exitCode).toBe(0);
  const home = join(dir, "probe-home");
  mkdirSync(home);
  writeFileSync(join(home, ".env"), "DORITERM_2347_DOTENV=set\n");
  writeFileSync(join(home, "preload.ts"), 'process.env["DORITERM_2347_BUNFIG"] = "set";\n');
  writeFileSync(join(home, "bunfig.toml"), 'preload = ["./preload.ts"]\n');
  const { DORITERM_2347_DOTENV: _d, DORITERM_2347_BUNFIG: _b, ...env } = process.env;
  const run = Bun.spawnSync([outfile], { cwd: home, env, stdout: "pipe" });
  expect({ code: run.exitCode, stdout: run.stdout.toString() }).toEqual({
    code: 0,
    stdout: '{"dotenv":null,"bunfig":null}\n',
  });
});

const HOST_CLI = join(import.meta.dir, "..", "..", "host", "src", "cli.ts");

/** Starts `command` as a host whose home holds an older host's skill, until it logs `line`; what it changed there. */
async function startedAtHome(name: string, command: readonly string[], line: string) {
  const root = join(dir, name);
  const home = decoyHome(join(root, "home"));
  const hc = join(root, "hc");
  writeFileSync(hc, '#!/bin/sh\necho "hc 0.1.99"\n', { mode: 0o755 });
  const before = filesIn(home);
  const args = ["--listen", "127.0.0.1:0", "--no-relay", "--hc", hc, "--state-dir", join(root, "state")];
  const host = Bun.spawn([...command, ...args], {
    env: { ...process.env, HOME: home },
    stdout: "ignore",
    stderr: "pipe",
  });
  let log = "";
  for await (const text of host.stderr.pipeThrough(new TextDecoderStream())) {
    log += text;
    if (log.includes(line)) break;
  }
  host.kill();
  await host.exited;
  return { log, changed: changesIn(home, before) };
}

test.skipIf(process.platform === "win32")(
  "a host started by hand from source leaves an older host's skill and extension as they are (#4915)",
  async () => {
    const line = "started by hand from source: installed agent skills are left as they are";
    const { log, changed } = await startedAtHome("source", [process.execPath, HOST_CLI], line);
    expect(log).toContain(line);
    expect(changed).toEqual([]);
  },
);

test.skipIf(process.platform !== "linux")(
  "a host the installed service runs from source updates an older host's skill and extension as it starts",
  async () => {
    // As systemd starts a unit: the pid it names is the one the program runs under.
    const unit = ["sh", "-c", 'SYSTEMD_EXEC_PID=$$ exec "$@"', "sh", process.execPath, HOST_CLI];
    const { log } = await startedAtHome("service", unit, "agent skill: updated doriterm-dsp");
    expect(log).toContain("agent skill: updated doriterm in");
    expect(log).toContain("agent skill: updated doriterm-dsp in");
  },
);

describe("release host", () => {
  const outfile = join(dir, "doriface-host");
  const compileBudgetMs = 30_000;
  beforeAll(async () => {
    expect(await compileHost(nativeTarget(), outfile, "9.8.7-rc.1")).toBe(0);
  }, compileBudgetMs);

  test.skipIf(process.platform === "win32")("updates an older host's skill and extension as it starts", async () => {
    const { log } = await startedAtHome("release", [outfile], "agent skill: updated doriterm-dsp");
    expect(log).toContain("agent skill: updated doriterm in");
    expect(log).toContain("agent skill: updated doriterm-dsp in");
  });

  test("a host compiled for a release version reports that version", () => {
    const run = Bun.spawnSync([outfile, "--version"], { stdout: "pipe", stderr: "pipe" });
    expect({ code: run.exitCode, stdout: run.stdout.toString() }).toEqual({
      code: 0,
      stdout: "doriface-host 9.8.7-rc.1\n",
    });
  });

  test("bundled and installed skills carry the release version", async () => {
    // The skill is read when the host is compiled (a macro): the binary carries it, SDK included, at its own version
    // (#2653, #4339), and a copy it installs names that version in its SKILL.md (#3438).
    const home = join(dir, "home");
    // omo's agent directory is this home's, never the one the machine running the test names.
    const { OMO_CODING_AGENT_DIR: _machinesOmo, ...machineEnv } = process.env;
    const skill = (args: readonly string[]) =>
      Bun.spawnSync([outfile, "skill", ...args], { env: { ...machineEnv, HOME: home }, stdout: "pipe" });
    const missing = [{ dir: "~/.agents/skills", state: "missing" }];
    expect(JSON.parse(skill(["status", "--json"]).stdout.toString())).toEqual({
      bundled: "9.8.7-rc.1",
      dirs: missing,
      skills: [
        { name: "doriterm", bundled: "9.8.7-rc.1", dirs: missing },
        // The omo extension is carried too, and has no directory while omo is not set up here.
        { name: "doriterm-dsp", bundled: "9.8.7-rc.1", dirs: [] },
      ],
    });
    mkdirSync(join(home, ".omo", "agent"), { recursive: true });
    expect(skill(["install", "--state-dir", join(dir, "state")]).exitCode).toBe(0);
    const installed = join(home, ".agents", "skills", "doriterm");
    expect(await Bun.file(join(installed, "SKILL.md")).text()).toContain('metadata:\n  version: "9.8.7-rc.1"');
    expect(await Bun.file(join(installed, "scripts", "sdk.ts")).exists()).toBe(true);
    const extension = join(home, ".omo", "agent", "extensions", "doriterm-dsp");
    expect(await Bun.file(join(extension, "index.ts")).exists()).toBe(true);
    expect(await Bun.file(join(extension, ".doriface-host.json")).text()).toContain('"version": "9.8.7-rc.1"');
  });
});
