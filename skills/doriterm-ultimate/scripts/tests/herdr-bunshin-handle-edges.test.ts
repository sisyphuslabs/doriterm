import { describe, expect, test } from "bun:test";
import { CommandKilledError, StdinActivityTimeoutError } from "../src/bunshin/errors.ts";
import { localCore } from "./support/local-core.ts";

const screen = (text: string) => ({ text, complete: true, how: "history" });

const started = async (command: string, now?: () => number) => {
  const core = localCore([{ name: "box" }], {}, now === undefined ? {} : { now });
  return { core, handle: await (await core.bunshin.machines.get("box")).spawn(command) };
};

const lastWaitTimeout = (core: ReturnType<typeof localCore>): unknown =>
  core.sent[core.calls.lastIndexOf("terminal.wait")]?.["timeout"];

describe("the stdin activity check", () => {
  test("a reply printed after the input counts, the gate is waited in fractions of a second", async () => {
    const { core, handle } = await started("read x; echo got-$x; read y");
    core.answerNext("terminal.read", undefined);
    core.answerNext("terminal.read", screen("got-hi"));
    const waiting = core.nextRunning("terminal.wait");

    const wrote = handle.write("hi\n", { expectActivityMs: 250 });
    await waiting;
    const timeout = lastWaitTimeout(core);
    core.expireDeadlines();
    const effect = await wrote;
    await handle.kill();

    expect([timeout, effect.stdinEffect.observed, effect.status.output]).toEqual([
      0.25,
      true,
      "got-hi",
    ]);
  });

  test("output printed before the input is not its effect", async () => {
    const { core, handle } = await started("echo a; echo b; echo c; read x; read y");
    core.answerNext("terminal.read", screen("a\nb\nc"));
    core.answerNext("terminal.read", screen("a\nb\nc"));
    const waiting = core.nextRunning("terminal.wait");

    const wrote = handle.write("x\n", { expectActivityMs: 250 }).catch((error: unknown) => error);
    await waiting;
    core.expireDeadlines();
    const silence = await wrote;
    await handle.kill();

    expect(silence).toBeInstanceOf(StdinActivityTimeoutError);
  });
});

describe("reads and waits", () => {
  test("the final read comes after hc saw the end, so it holds the last output", async () => {
    const { core, handle } = await started("read x; echo tail");
    const gate = Promise.withResolvers<void>();
    core.answerNext("terminal.get", undefined, () => gate.promise);

    const looking = handle.status();
    await handle.write("\n");
    await core.rpc("terminal.wait", { terminal: handle.handleId });
    gate.resolve();
    await looking;
    const exit = await handle.wait();

    expect(exit.output).toBe("tail\r\n");
  });

  test("wait({ until, timeoutSeconds }) asks hc for fractions of a second", async () => {
    const clock = { ms: 0 };
    const { core, handle } = await started("sleep 60", () => clock.ms);
    const waiting = core.nextRunning("terminal.wait");

    const waited = handle.wait({ until: ["exited"], timeoutSeconds: 0.3 });
    await waiting;
    const timeout = lastWaitTimeout(core);
    clock.ms = 400;
    core.expireDeadlines();
    const result = await waited;
    await handle.kill();

    expect([timeout, result.reason]).toEqual([0.3, "timeout"]);
  });

  test("wait({ until, timeoutSeconds }) hands out what every look of the wait saw", async () => {
    const clock = { ms: 0 };
    const { core, handle } = await started("sleep 60", () => clock.ms);
    core.answerNext("terminal.read", screen("hello"));
    core.answerNext("terminal.read", screen("hello"));
    const waiting = core.nextRunning("terminal.wait");

    const waited = handle.wait({ until: ["exited"], timeoutSeconds: 0.3 });
    await waiting;
    clock.ms = 400;
    core.expireDeadlines();
    const result = await waited;
    await handle.kill();

    expect([result.reason, result.status.output]).toEqual(["timeout", "hello"]);
  });

  test("a command that prints a marker-like line keeps all of its output", async () => {
    const { handle } = await started(
      "echo first; printf '%s\\n' '--- herdr-bunshin: output begins ---'; echo last",
    );

    const exit = await handle.wait();

    expect(exit.output).toBe("first\r\n--- herdr-bunshin: output begins ---\r\nlast\r\n");
  });
});

describe("kill", () => {
  const killedWhileWaiting = async (killLandsFirst: boolean) => {
    const { core, handle } = await started("sleep 60");
    const parked = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const ended = { ended: true, reason: "exit", terminal: handle.handleId, turn: 0, children: [] };
    core.answerNext("terminal.wait", ended, () => {
      parked.resolve();
      return resume.promise;
    });
    const pending = handle.wait().catch((error: unknown) => error);
    await parked.promise;
    const reading = Promise.withResolvers<void>();
    const getBack = Promise.withResolvers<void>();
    core.answerNext("terminal.get", undefined, () => {
      reading.resolve();
      return getBack.promise;
    });
    resume.resolve();
    await reading.promise;
    if (!killLandsFirst) getBack.resolve();
    await handle.kill();
    getBack.resolve();
    return pending;
  };

  test("a kill during a pending wait() settles it as killed, whichever read lands first", async () => {
    expect(await killedWhileWaiting(true)).toBeInstanceOf(CommandKilledError);
    expect(await killedWhileWaiting(false)).toBeInstanceOf(CommandKilledError);
  });

  test("a kill that failed leaves the command usable", async () => {
    const { core, handle } = await started("read x; echo got:$x");
    core.failNext("terminal.kill");

    const failed = await handle.kill().then(
      () => "resolved",
      () => "failed",
    );
    await handle.write("hi\n");
    const exit = await handle.wait();

    expect([failed, exit.exitCode, exit.output]).toEqual(["failed", 0, "got:hi\r\n"]);
  });
});
