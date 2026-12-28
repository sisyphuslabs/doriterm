import { describe, expect, test } from "bun:test";
import { invokeCall, type TerminalCalls } from "../src/bunshin/invoke.ts";
import { hcClient } from "../src/hc/client.ts";
import { rawOf } from "../src/json.ts";
import { boxWith, caught, SHELL } from "./support/fake-endpoint.ts";
import { localCore } from "./support/local-core.ts";

const CUT = { ...SHELL, stdout: "progress\n", stderr: "warn\n", exitCode: null, timedOut: true };

const none = () => Promise.reject(new Error("unused"));
const noTerminals: TerminalCalls = {
  exec_command: none,
  write_stdin: none,
  wait_for_command: none,
  kill_terminal: none,
};

/** An op as the executor runs it, on a machine whose clock the test moves. */
const onMachine = () => {
  const clock = { ms: 0 };
  const core = localCore([{ name: "box" }], {}, { now: () => clock.ms });
  const remote = { hc: hcClient(core.rpc), on: "box", alias: "box" };
  const run = (op: "shell" | "exec.command", args: unknown) =>
    invokeCall(remote, op, args, noTerminals, () => clock.ms);
  return { clock, core, run };
};

describe("a command past its time limit keeps what it printed", () => {
  test("m.exec on the executor, on a plain and on a task machine", async () => {
    const { box } = await boxWith({ shell: () => CUT });
    const kept = { stdout: "progress\n", stderr: "warn\n", timedOut: true, exitCode: undefined };

    expect(await box.exec("x", { timeoutSeconds: 1 })).toMatchObject(kept);
    expect(await box.withTask("t").exec("x", { timeoutSeconds: 1 })).toMatchObject(kept);
  });

  test("invoke of bunshin's own shell still fails there, on both", async () => {
    const { box } = await boxWith({ shell: () => CUT });
    const args = { command: "x", timeoutMs: 1000 };

    const failed = await Promise.all(
      [box, box.withTask("t")].map((machine) => caught(machine.invoke("shell", args))),
    );

    expect(failed.map((error) => rawOf(error)["code"])).toEqual(["timed_out", "timed_out"]);
  });

  test("the executor's shell op answers a result, not an error", async () => {
    const { core, run } = onMachine();
    core.alterExec(
      (line) => line === "printf part",
      (reply) => ({ ...reply, code: null, timed_out: true }),
    );

    const ran = await run("shell", { command: "printf part", timeoutMs: 1000 });

    expect(ran).toMatchObject({ stdout: "part", timedOut: true });
  });

  test("exec.command past hc's exec cap, where the command runs in a terminal", async () => {
    const { clock, core, run } = onMachine();
    const exec = (line: string) => core.rpc("machine.exec", { on: "box", line });
    await exec("mkfifo printed");
    const waiting = core.nextRunning("terminal.wait");

    const answer = run("exec.command", {
      command: "echo out; echo err >&2; echo > printed; sleep 30",
      timeoutMs: 700_000,
    });
    await waiting;
    await exec("cat printed");
    clock.ms = 700_001;
    core.expireDeadlines();

    expect(await answer).toMatchObject({
      stdout: "out\n",
      stderr: "err\n",
      status: { kind: "timed_out" },
    });
  });
});
