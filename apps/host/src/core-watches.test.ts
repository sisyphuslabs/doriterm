import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { coreWatches } from "./core-watches.ts";

const scratch = mkdtempSync(join(tmpdir(), "core-watches-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const core = { hc: "hc-that-is-never-run", session: "never" };

/** The watches a host with these options opens (none is started: nothing here calls ensure), and their names. */
async function open(options: { readonly stateDir?: string; readonly resume?: boolean; readonly hcVersion?: string }) {
  if (options.stateDir !== undefined) mkdirSync(options.stateDir, { mode: 0o700 });
  const names: string[] = [];
  const watches = coreWatches(core, { ...options, log: () => undefined }, (name) => names.push(name));
  await watches.stop();
  return { names, tokens: watches.runTokens };
}

test.skipIf(process.platform === "win32")("stop ends children that ignore a closed stdin", async () => {
  const hc = join(scratch, "deaf-hc");
  writeFileSync(hc, "#!/bin/sh\nexec sleep 60\n", { mode: 0o755 });
  const stateDir = join(scratch, "deaf");
  mkdirSync(stateDir, { mode: 0o700 });
  const kills: (() => readonly string[])[] = [];
  const watches = coreWatches({ hc }, { stateDir, log: () => undefined }, (_name, _stop, kill) =>
    kills.push(kill ?? (() => [])),
  );
  watches.ensure();
  await watches.stop();
  expect(kills.map((kill) => kill())).toEqual([[], []]);
});

describe.skipIf(process.platform === "win32")("coreWatches: program resume", () => {
  test("is on for a host with a state dir: runs get tokens and its records live there", async () => {
    const stateDir = join(scratch, "on");
    const { names, tokens } = await open({ stateDir });
    expect(names).toContain("resume watch");
    expect(tokens).toBeDefined();
    expect(existsSync(join(stateDir, "resume"))).toBe(true);
  });

  test("a host running as root gives no token and keeps no record", async () => {
    const stateDir = join(scratch, "root");
    const getuid = spyOn(process, "getuid").mockReturnValue(0);
    try {
      const { names, tokens } = await open({ stateDir });
      expect(names).not.toContain("resume watch");
      expect(tokens).toBeUndefined();
    } finally {
      getuid.mockRestore();
    }
    expect(existsSync(join(stateDir, "resume"))).toBe(false);
  });

  test("delegates resume to herdr-core once it provides native OSC 7577 state", async () => {
    const stateDir = join(scratch, "native");
    const { names, tokens } = await open({ stateDir, hcVersion: "0.1.23" });
    expect(names).not.toContain("resume watch");
    expect(tokens).toBeUndefined();
    expect(existsSync(join(stateDir, "resume"))).toBe(false);
  });

  test("turned off, or without a state dir, there is no resume", async () => {
    expect((await open({ stateDir: join(scratch, "off"), resume: false })).tokens).toBeUndefined();
    expect(existsSync(join(scratch, "off", "resume"))).toBe(false);
    expect((await open({})).tokens).toBeUndefined();
  });
});
