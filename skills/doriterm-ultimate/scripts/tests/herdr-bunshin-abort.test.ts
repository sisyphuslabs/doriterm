import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import type { CommandHandle } from "../src/bunshin/command.ts";
import { BunshinSessionError } from "../src/bunshin/errors.ts";
import type { Schedule } from "../src/bunshin/fanout.ts";
import type { StandaloneMachine } from "../src/bunshin/machine.ts";
import { rawOf, text } from "../src/json.ts";
import { localCore } from "./support/local-core.ts";

const bound = () => {
  const timers: (() => void)[] = [];
  const armed = Promise.withResolvers<void>();
  const schedule: Schedule = (_ms, fire) => {
    timers.push(fire);
    armed.resolve();
    return () => undefined;
  };
  const core = localCore([{ name: "a" }], {}, { schedule });
  return { core, armed: armed.promise, fire: () => timers[0]?.() };
};

const nameOf = (error: unknown): string =>
  error instanceof Error || error instanceof DOMException ? error.name : String(error);

const quoted = (line: string, pattern: RegExp): string => pattern.exec(line)?.[1] ?? "";

describe("a fanout deadline on the machine a callback holds", () => {
  test("a terminal shell waiting at the deadline stops, ends its command and removes its temp folder", async () => {
    const { core, armed, fire } = bound();
    const waiting = core.nextRunning("terminal.wait");
    const failed = Promise.withResolvers<unknown>();

    const result = core.bunshin.machines.fanout(
      ["a"],
      async (machine) => {
        failed.resolve(
          await machine.exec("sleep 30", { timeoutSeconds: 700 }).catch((error: unknown) => error),
        );
      },
      { timeoutSeconds: 0.1 },
    );
    await armed;
    await waiting;
    fire();
    core.expireDeadlines();
    await result;
    const failure = await failed.promise;
    const run = String(core.sent[core.calls.indexOf("terminal.run")]?.["line"]);
    const temp = quoted(run, />'([^']+)\/out'/);

    expect(failure).toBeInstanceOf(BunshinSessionError);
    expect(nameOf(failure instanceof BunshinSessionError ? failure.cause : failure)).toBe(
      "AbortError",
    );
    expect([core.runningTerminals(), core.liveTerminals()]).toEqual([0, 0]);
    expect([temp !== "", existsSync(temp)]).toEqual([true, false]);
  });

  test("a tool call that started its command before the deadline still returns the command's frame", async () => {
    const { core, armed, fire } = bound();
    core.answerNext("terminal.run", undefined, async () => {
      await armed;
      fire();
    });
    const framed = Promise.withResolvers<unknown>();

    await core.bunshin.machines.fanout(
      ["a"],
      async (machine) => {
        framed.resolve(
          await machine.exec_command({ cmd: "sleep 60" }).catch((error: unknown) => error),
        );
      },
      { timeoutSeconds: 0.1 },
    );
    const frame = await framed.promise;
    const handleId = text(rawOf(frame), "handleId") ?? "";
    const running = core.runningTerminals();
    await core.rpc("terminal.kill", { terminal: handleId });

    expect(nameOf(frame)).not.toBe("BunshinSessionError");
    expect([handleId !== "", running]).toEqual([true, 1]);
  });

  test("a write_stdin waiting for activity at the deadline rejects and leaves its command running", async () => {
    const { core, armed, fire } = bound();
    const waiting = core.nextRunning("terminal.wait");
    const started = Promise.withResolvers<string>();
    const written = Promise.withResolvers<unknown>();

    const result = core.bunshin.machines.fanout(
      ["a"],
      async (machine) => {
        const handleId = text(rawOf(await machine.exec_command({ cmd: "cat" })), "handleId") ?? "";
        started.resolve(handleId);
        written.resolve(
          await machine
            .write_stdin({ handle_id: handleId, data: "x\n", expectActivityMs: 1000 })
            .catch((error: unknown) => error),
        );
      },
      { timeoutSeconds: 0.1 },
    );
    await armed;
    await waiting;
    fire();
    await result;
    const failure = await written.promise;
    const running = core.runningTerminals();
    await core.rpc("terminal.kill", { terminal: await started.promise });

    expect(failure).toBeInstanceOf(BunshinSessionError);
    expect(nameOf(failure instanceof BunshinSessionError ? failure.cause : failure)).toBe(
      "AbortError",
    );
    expect(running).toBe(1);
  });

  test("a handle's wait in flight at the deadline stops with the reason itself", async () => {
    const { core, armed, fire } = bound();
    const waiting = core.nextRunning("terminal.wait");
    const spawned = Promise.withResolvers<string>();
    const waited = Promise.withResolvers<unknown>();

    const result = core.bunshin.machines.fanout(
      ["a"],
      async (machine) => {
        const handle = await machine.spawn("sleep 60");
        spawned.resolve(handle.handleId);
        waited.resolve(await handle.wait().catch((error: unknown) => error));
      },
      { timeoutSeconds: 0.1 },
    );
    await armed;
    await waiting;
    fire();
    await result;
    const outcome = await waited.promise;
    await core.rpc("terminal.kill", { terminal: await spawned.promise });

    expect(outcome).not.toBeInstanceOf(BunshinSessionError);
    expect(nameOf(outcome)).toBe("AbortError");
  });

  test("after the deadline a new call and an earlier handle are refused; machines.get's machine is not", async () => {
    const { core, armed, fire } = bound();
    const target = await core.bunshin.machines.get("a");
    const held = Promise.withResolvers<void>();
    const got = Promise.withResolvers<{ machine: StandaloneMachine; handle: CommandHandle }>();

    const result = core.bunshin.machines.fanout(
      ["a"],
      async (machine) => {
        got.resolve({ machine, handle: await machine.spawn("sleep 60") });
        await held.promise;
      },
      { timeoutSeconds: 0.1 },
    );
    await armed;
    const { machine, handle } = await got.promise;
    fire();
    await result;
    const call = await machine.exec("true").catch((error: unknown) => error);
    const looked = await handle.status().catch((error: unknown) => error);
    const killed = await handle.kill().catch((error: unknown) => error);
    const free = await target.exec("echo ok");
    held.resolve();
    await core.rpc("terminal.kill", { terminal: handle.handleId });

    expect(call).not.toBeInstanceOf(BunshinSessionError);
    expect([nameOf(call), nameOf(looked), nameOf(killed)]).toEqual([
      "AbortError",
      "AbortError",
      "AbortError",
    ]);
    expect(free.stdout).toBe("ok\n");
  });
});
