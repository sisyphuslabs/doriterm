import { describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { BunshinSessionError } from "../src/bunshin/errors.ts";
import { TerminalInvokeError } from "../src/bunshin/exec-command.ts";
import { invokeCall, type TerminalCalls } from "../src/bunshin/invoke.ts";
import { hcClient } from "../src/hc/client.ts";
import { rawOf, text } from "../src/json.ts";
import { localCore } from "./support/local-core.ts";

const boxed = async () => {
  const core = localCore();
  return { core, box: await core.bunshin.machines.get("box") };
};

const causeOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof BunshinSessionError ? error.cause : error),
  );

const noTerminals: TerminalCalls = {
  exec_command: () => Promise.reject(new Error("unused")),
  write_stdin: () => Promise.reject(new Error("unused")),
  wait_for_command: () => Promise.reject(new Error("unused")),
  kill_terminal: () => Promise.reject(new Error("unused")),
};

describe("echo answers its arguments as sent", () => {
  test("through invoke", async () => {
    const { box } = await boxed();

    expect(await box.invoke("echo", { a: [1, "x"], b: null })).toEqual({ a: [1, "x"], b: null });
  });

  test("a value that is not an object, and no value at all", async () => {
    const core = localCore();
    const remote = { hc: hcClient(core.rpc), on: "box", alias: "box" };
    const echo = (given: unknown) => invokeCall(remote, "echo", given, noTerminals, Date.now);

    expect(await Promise.all([echo("hi"), echo([1, 2]), echo(undefined)])).toEqual([
      "hi",
      [1, 2],
      undefined,
    ]);
    expect(core.calls).toEqual([]);
  });
});

describe("exec.command answers in bunshin's shape", () => {
  test("output, exit status, duration and the folder as given", async () => {
    const { box } = await boxed();
    const root = realpathSync("/");

    const ran = rawOf(
      await box.invoke("exec.command", {
        command: 'printf out; printf err >&2; echo "$GREETING"; exit 3',
        cwd: root,
        env: { GREETING: "hi" },
      }),
    );

    expect(ran).toMatchObject({
      stdout: "outhi\n",
      stderr: "err",
      status: { kind: "exited", exitCode: 3 },
      cwd: root,
    });
    expect(Object.keys(ran).toSorted()).toEqual([
      "cwd",
      "durationMs",
      "status",
      "stderr",
      "stdout",
    ]);
  });

  test("without a cwd it runs, and answers, in the machine's own folder", async () => {
    const { core, box } = await boxed();

    const ran = rawOf(await box.invoke("exec.command", { command: "pwd" }));

    const home = realpathSync(core.home("box"));

    expect(text(ran, "cwd")).toBe(home);
    expect(ran["stdout"]).toBe(`${home}\n`);
  });

  test("a timeout answers status timed_out, its budget sent to hc in whole seconds", async () => {
    const { core, box } = await boxed();
    const armed = Promise.withResolvers<void>();
    core.gateExecWhen(
      (line) => line === "sleep 30",
      async () => {
        armed.resolve(core.nextRunning("machine.exec"));
      },
    );

    const answer = box.invoke("exec.command", { command: "sleep 30", timeoutMs: 1500 });
    await armed.promise;
    core.expireDeadlines();
    const ran = rawOf(await answer);
    const sent = core.sent.find((params) => params["line"] === "sleep 30");

    expect(ran).toMatchObject({ stdout: "", stderr: "", status: { kind: "timed_out" } });
    expect(sent?.["timeout"]).toBe(2);
  });

  test("a timed-out answer keeps the output hc returned", async () => {
    const { core, box } = await boxed();
    core.alterExec(
      (line) => line === "printf part",
      (reply) => ({ ...reply, code: null, timed_out: true }),
    );

    const ran = rawOf(
      await box.invoke("exec.command", { command: "printf part", timeoutMs: 5000 }),
    );

    expect(ran).toMatchObject({ stdout: "part", status: { kind: "timed_out" } });
  });

  test("a budget past hc's exec cap runs in a terminal and still answers", async () => {
    const { core, box } = await boxed();

    const ran = rawOf(
      await box.invoke("exec.command", { command: "echo long", timeoutMs: 700_000 }),
    );

    expect(ran).toMatchObject({ stdout: "long\n", status: { kind: "exited", exitCode: 0 } });
    expect(core.calls).toContain("terminal.run");
  });

  test("hc ending an untimed command at its cap is an io_error, not a bunshin timeout", async () => {
    const { core, box } = await boxed();
    core.alterExec(
      (line) => line === "echo capped",
      (reply) => ({ ...reply, code: null, timed_out: true }),
    );

    const cause = await causeOf(box.invoke("exec.command", { command: "echo capped" }));

    expect(cause).toBeInstanceOf(TerminalInvokeError);
    expect(rawOf(cause)["code"]).toBe("io_error");
  });
});

describe("listTools serves echo and exec.command", () => {
  test("with bunshin's argument names", async () => {
    const core = localCore();

    const tools = await core.bunshin.listTools("box");
    const exec = tools.find((tool) => tool.name === "exec.command");

    expect(tools.some((tool) => tool.name === "echo")).toBe(true);
    expect(exec?.inputSchema).toMatchObject({
      required: ["command"],
      properties: { command: {}, cwd: {}, env: {}, timeoutMs: {} },
    });
  });
});

describe("exec.command refuses as bunshin does", () => {
  test.each([
    ["no command", {}, "malformed_input", "command must be a string"],
    ["a blank command", { command: "  " }, "empty_command", "command must not be empty"],
    [
      "a zero timeout",
      { command: "true", timeoutMs: 0 },
      "invalid_timeout",
      "timeoutMs must be greater than zero",
    ],
    [
      "a negative timeout",
      { command: "true", timeoutMs: -1 },
      "malformed_input",
      "timeoutMs must be a non-negative safe integer",
    ],
    [
      "an env value that is not a string",
      { command: "true", env: { A: 1 } },
      "malformed_input",
      "env.A must be a string",
    ],
    [
      "a cwd that is not a folder",
      { command: "true", cwd: "/no/such/dir" },
      "invalid_cwd",
      "invalid cwd: /no/such/dir",
    ],
  ])("%s", async (_, args, code, message) => {
    const { box } = await boxed();

    const cause = await causeOf(box.invoke("exec.command", args));

    expect(cause).toBeInstanceOf(TerminalInvokeError);
    expect(cause).toMatchObject({ name: "TerminalInvokeError", code, message });
  });
});
