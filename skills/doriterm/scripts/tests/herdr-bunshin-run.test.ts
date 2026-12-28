import { describe, expect, test } from "bun:test";
import { freshOf, windowOf } from "../src/bunshin/command-output.ts";
import {
  CapabilityUnavailableError,
  CommandKilledError,
  StdinActivityTimeoutError,
} from "../src/bunshin/errors.ts";
import { runShell } from "../src/bunshin/shell.ts";
import { hcClient } from "../src/hc/client.ts";
import { localCore, type Limits } from "./support/local-core.ts";

const clocked = (limits: Limits = {}) => {
  const clock = { ms: 0 };
  const core = localCore([{ name: "box" }], limits, { now: () => clock.ms });
  return { clock, core, remote: { hc: hcClient(core.rpc), on: "box", alias: "box" } };
};

const raced = (waiting: Promise<void>, outcome: Promise<unknown>): Promise<string> =>
  Promise.race([waiting.then(() => "still waiting"), outcome.then(() => "gave up")]);

describe("shell", () => {
  test("a command past its timeout is a result with timedOut, as on a Doriterm machine", async () => {
    const core = localCore();
    const box = await core.bunshin.machines.get("box");
    const running = core.nextRunning("machine.exec");

    const outcome = box.exec("sleep 20", { timeoutSeconds: 1 });
    await running;
    core.expireDeadlines();

    expect(await outcome).toMatchObject({ timedOut: true, exitCode: undefined });
  });

  test("bunshin's own shell still fails at its timeout", async () => {
    const core = localCore();
    const box = await core.bunshin.machines.get("box");
    const running = core.nextRunning("machine.exec");

    const outcome = box
      .invoke("shell", { command: "sleep 20", timeoutMs: 1000 })
      .catch((error: unknown) => error);
    await running;
    core.expireDeadlines();

    const failed = await outcome;
    expect(failed).toMatchObject({ kind: "timeout", code: "timed_out" });
    expect(String(failed instanceof Error ? failed.cause : failed)).toMatch(
      /^Error: timed out after \d+ ms$/,
    );
  });

  test("a timeout above hc's exec cap runs in a terminal, keeps stdout apart from stderr and cleans up", async () => {
    const { core, remote } = clocked();

    const ran = await runShell(remote, "echo out; echo err >&2; exit 5", { timeoutMs: 700_000 });

    expect(ran).toMatchObject({ stdout: "out\n", stderr: "err\n", exitCode: 5, timedOut: false });
    expect(core.calls).toContain("terminal.run");
    expect(core.liveTerminals()).toBe(0);
  });

  test("a failure while waiting ends the command, removes its terminal and reports the first error", async () => {
    const { core, remote } = clocked();
    core.failNext("terminal.wait");

    const failure = await runShell(remote, "sleep 30", { timeoutMs: 700_000 }).catch(
      (error: unknown) => error,
    );

    expect(String(failure)).toContain("the link to the machine dropped");
    expect([core.runningTerminals(), core.liveTerminals()]).toEqual([0, 0]);
  });

  test("a timeout above one hour is honoured, not cut to one hour", async () => {
    const { clock, core, remote } = clocked();
    const first = core.nextRunning("terminal.wait");
    const outcome = runShell(remote, "sleep 30", { timeoutMs: 7_200_000 }, () => clock.ms);
    await first;

    const second = core.nextRunning("terminal.wait");
    clock.ms = 3_600_001;
    core.expireDeadlines();
    expect(await raced(second, outcome)).toBe("still waiting");
    clock.ms = 7_200_001;
    core.expireDeadlines();

    expect(await outcome).toMatchObject({ timedOut: true, durationMs: 7_200_001 });
    expect([core.runningTerminals(), core.liveTerminals()]).toEqual([0, 0]);
  });
});

describe("spawned command output", () => {
  test("wait returns the exit code and the whole output, and the terminal is removed", async () => {
    const core = localCore();
    const box = await core.bunshin.machines.get("box");

    const exit = await (await box.spawn("echo first; echo second; exit 4")).wait();

    expect(exit).toMatchObject({ exitCode: 4, output: "first\r\nsecond\r\n", truncated: false });
    expect(core.liveTerminals()).toBe(0);
  });

  test.each([
    ["trailing spaces and trailing blank lines are dropped", "one  \n\n\n", "one\r\n"],
    ["output that is only blank lines is empty", " \n\n", ""],
  ])("%s", (_case, screen, text) => {
    expect(windowOf(screen, undefined, true).text).toBe(text);
  });

  test("after the history rolls, only what is new is handed out", () => {
    const before = "1\r\n2\r\n3\r\n4\r\n";

    expect(freshOf(before, "3\r\n4\r\n5\r\n6\r\n")).toEqual({ fresh: "5\r\n6\r\n", gap: false });
    expect(freshOf(before, "8\r\n9\r\n")).toEqual({ fresh: "8\r\n9\r\n", gap: true });
    expect(freshOf(before, `${before}5\r\n`)).toEqual({ fresh: "5\r\n", gap: false });
  });

  test("a written line reaches stdin; once ended, status answers its final read again", async () => {
    const box = await localCore().bunshin.machines.get("box");
    const handle = await box.spawn("read x; echo got:$x");

    await handle.write("hi\n");
    const waited = await handle.wait({ until: ["exited"], timeoutSeconds: 5 });
    const first = await handle.status();
    const again = await handle.status();

    expect([waited.matched, waited.status.output, waited.status.exitCode]).toEqual([
      true,
      "got:hi\r\n",
      0,
    ]);
    expect(first.output).toBe("got:hi\r\n");
    expect(again).toEqual(first);
  });
});

describe("spawned command handle", () => {
  test("wait for a state without timeoutMs keeps waiting past 170 s, as bunshin's does", async () => {
    const { clock, core } = clocked();
    const handle = await (await core.bunshin.machines.get("box")).spawn("sleep 60");
    const first = core.nextRunning("terminal.wait");
    const waited = handle.wait({ until: ["exited"] });
    await first;

    const second = core.nextRunning("terminal.wait");
    clock.ms = 200_000;
    core.expireDeadlines();
    expect(await raced(second, waited)).toBe("still waiting");
    await handle.kill();

    expect(await waited).toMatchObject({ matched: false, reason: "terminal" });
  });

  test("expectActivityMs is range-checked, and silence after the write throws StdinActivityTimeoutError", async () => {
    const core = localCore();
    const handle = await (await core.bunshin.machines.get("box")).spawn("sleep 60");

    const outOfRange = await handle
      .write("x\n", { expectActivityMs: 5 })
      .catch((error: unknown) => error);
    const armed = core.nextRunning("terminal.wait");
    const silent = handle.write("x\n", { expectActivityMs: 1000 }).catch((error: unknown) => error);
    await armed;
    core.expireDeadlines();
    const silence = await silent;
    await handle.kill();

    expect(outOfRange).toBeInstanceOf(TypeError);
    expect(silence).toBeInstanceOf(StdinActivityTimeoutError);
    expect(silence instanceof StdinActivityTimeoutError ? silence.acceptedBytes : -1).toBe(2);
  });

  test("activity after a write is reported as observed", async () => {
    const handle = await (
      await localCore().bunshin.machines.get("box")
    ).spawn("read x; echo got:$x");

    const wrote = await handle.write("hi\n", { expectActivityMs: 1000 });

    expect([wrote.stdinEffect, wrote.status.output]).toEqual([
      { observed: true, acceptedBytes: 3 },
      "got:hi\r\n",
    ]);
  });

  test("a killed command reports killed; waiting on it or writing to it throws CommandKilledError", async () => {
    const box = await localCore().bunshin.machines.get("box");
    const handle = await box.spawn("sleep 60");

    await handle.kill();

    expect((await handle.status()).lifecycle).toEqual({
      state: "killed",
      stdinOpen: false,
      outputClosed: true,
    });
    expect(await handle.wait().catch((error: unknown) => error)).toBeInstanceOf(CommandKilledError);
    expect(await handle.write("x\n").catch((error: unknown) => error)).toBeInstanceOf(
      CommandKilledError,
    );
  });

  test("input without a newline is refused, since hc can only submit whole lines", async () => {
    const box = await localCore().bunshin.machines.get("box");
    const handle = await box.spawn("sleep 60");

    const refusal = await handle.write("partial").catch((error: unknown) => error);
    await handle.kill();

    expect(refusal).toBeInstanceOf(CapabilityUnavailableError);
  });
});
