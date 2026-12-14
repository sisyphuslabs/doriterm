import { describe, expect, test } from "bun:test";
import { TerminalLifecycleUnsupportedError } from "../src/bunshin/command-errors.ts";
import {
  BunshinSessionError,
  CommandHandleLostError,
  CommandKilledError,
  StdinActivityTimeoutError,
} from "../src/bunshin/errors.ts";
import { FakeTerminalOps, LIFECYCLE, machineError } from "./support/fake-terminal-ops.ts";

const failure = (work: Promise<unknown>): Promise<unknown> => work.catch((error: unknown) => error);

describe("spawn", () => {
  test("asks for a lifecycle only when the machine advertises one, and sends the cwd", async () => {
    const fake = new FakeTerminalOps();
    await fake.start(LIFECYCLE, {}, { cwd: "/w" });
    const withFeature = fake.argsOf("exec_command");
    await fake.start([]);
    const without = fake.argsOf("exec_command");

    expect([withFeature, without]).toEqual([
      { cmd: "cmd", yield_ms: 250, lifecycleVersion: 1, workdir: "/w" },
      { cmd: "cmd", yield_ms: 250 },
    ]);
  });
});

describe("write()", () => {
  test("sends the bytes as given, with no newline needed", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE);
    const answer = await handle.write("no newline");

    expect(answer).toBeUndefined();
    expect(fake.argsOf("write_stdin")).toEqual({
      handle_id: id,
      data: "no newline",
      yield_ms: 250,
      lifecycleVersion: 1,
    });
  });

  test("with expectActivityMs answers the effect the machine observed", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE);
    fake.term(id).onStdin = (data) => `got ${data}`;
    const result = await handle.write("hi", { expectActivityMs: 500 });

    expect([result.stdinEffect, result.status.output]).toEqual([
      { acceptedBytes: 2, observed: true },
      "got hi",
    ]);
    expect(fake.argsOf("write_stdin")).toMatchObject({ expectActivityMs: 500 });
  });

  test("activity not observed is StdinActivityTimeoutError, from a frame or from an error", async () => {
    const fake = new FakeTerminalOps();
    const { handle } = await fake.start(LIFECYCLE);
    const fromFrame = await failure(handle.write("hi", { expectActivityMs: 250 }));
    fake.activityTimeoutAsError = true;
    const fromError = await failure(handle.write("abc", { expectActivityMs: 250 }));

    expect(fromFrame).toBeInstanceOf(StdinActivityTimeoutError);
    expect(fromError).toBeInstanceOf(StdinActivityTimeoutError);
    expect([fromFrame, fromError]).toMatchObject([
      { acceptedBytes: 2, status: { state: "running" } },
      { acceptedBytes: 3, status: { state: "running" } },
    ]);
  });

  test("the activity gate checks its arguments and needs terminal-lifecycle:v1", async () => {
    const fake = new FakeTerminalOps();
    const { handle } = await fake.start(LIFECYCLE);
    const bad = await Promise.all(
      [
        ["", 500],
        ["x", 249],
        ["x", 10_001],
        ["x", 300.5],
      ].map(([data, ms]) => failure(handle.write(String(data), { expectActivityMs: Number(ms) }))),
    );
    const bare = await fake.start([]);
    const unsupported = await failure(bare.handle.write("x", { expectActivityMs: 500 }));

    expect(bad.every((error) => error instanceof TypeError)).toBe(true);
    expect(unsupported).toBeInstanceOf(TerminalLifecycleUnsupportedError);
    expect(fake.count("write_stdin")).toBe(0);
  });

  test("a gated answer without stdinEffect is a TypeError", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE);
    fake.write_stdin = () =>
      Promise.resolve({ handleId: id, output: "", state: "running", lastSeq: 0 });
    const error = await failure(handle.write("x", { expectActivityMs: 250 }));

    expect(error).toEqual(new TypeError("write_stdin result is missing stdinEffect"));
  });

  test("a machine without the feature gets no lifecycleVersion", async () => {
    const fake = new FakeTerminalOps();
    const { handle } = await fake.start([]);
    await handle.write("x");

    expect(fake.argsOf("write_stdin")).not.toHaveProperty("lifecycleVersion");
  });
});

describe("kill()", () => {
  test("called twice at once sends one kill, and later calls send none", async () => {
    const fake = new FakeTerminalOps();
    const { handle } = await fake.start(LIFECYCLE);
    const release = fake.hold("kill_terminal");
    const first = handle.kill();
    const second = handle.kill();
    release();
    await Promise.all([first, second]);
    await handle.kill();
    const status = await handle.status();
    const write = await failure(handle.write("x"));

    expect(fake.count("kill_terminal")).toBe(1);
    expect(fake.argsOf("kill_terminal")).toEqual({
      handle_id: handle.handleId,
      lifecycleVersion: 1,
    });
    expect([status.state, status.lifecycle]).toEqual([
      "killed",
      { state: "killed", stdinOpen: false, outputClosed: true },
    ]);
    expect(fake.count("wait_for_command")).toBe(0);
    expect(write).toBeInstanceOf(CommandKilledError);
  });

  test("a failed kill leaves the command running", async () => {
    const fake = new FakeTerminalOps();
    const { handle } = await fake.start(LIFECYCLE);
    fake.failNext("kill_terminal", machineError("terminal_error", "kill failed"));
    const error = await failure(handle.kill());
    await handle.write("still here");

    expect(error).toBeInstanceOf(BunshinSessionError);
    expect(fake.count("write_stdin")).toBe(1);
  });
});

describe("a handle the machine no longer knows", () => {
  test("is lost, and status() keeps answering the lost status without asking again", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE);
    fake.forget(id);
    const error = await failure(handle.status());
    const status = await handle.status();

    expect(error).toBeInstanceOf(CommandHandleLostError);
    expect(error).toMatchObject({ reason: "unknown_handle" });
    expect([status.state, status.lifecycle]).toEqual([
      "lost",
      { state: "lost", reason: "unknown_handle", stdinOpen: false, outputClosed: false },
    ]);
    expect(fake.count("wait_for_command")).toBe(1);
  });

  test("takes the machine's own lost reason when its error carries one", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE);
    fake.forget(id, {
      state: "lost",
      reason: "agent_restarted",
      stdinOpen: false,
      outputClosed: true,
    });
    const fromWait = await failure(handle.wait());
    const fromWrite = await failure(handle.write("x"));

    expect([fromWait, fromWrite]).toMatchObject([
      { reason: "agent_restarted" },
      { reason: "agent_restarted" },
    ]);
  });
});

describe("a frame on a machine without terminal-lifecycle:v1", () => {
  test("has its lifecycle ignored, its end mapped and its duration taken from this clock", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start([]);
    const waiting = { state: "waiting_input", stdinOpen: true, outputClosed: false };
    const frame = { handleId: id, output: "", lastSeq: 0 };
    fake.wait_for_command = () =>
      Promise.resolve({ ...frame, state: "running", lifecycle: waiting });
    const status = await handle.status();
    fake.clock.advance(70);
    fake.wait_for_command = () => Promise.resolve({ ...frame, state: "completed" });
    const exit = await handle.wait();

    expect(status.state).toBe("running");
    expect([exit.exitCode, exit.durationMs]).toEqual([0, 70]);
  });
});

describe("a frame without lifecycle data", () => {
  test("reads as running, then as exited with the frame's exit code", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start([]);
    fake.emit(id, "x");
    const running = await handle.status();
    fake.end(id, { state: "exited", exitCode: 3, stdinOpen: false, outputClosed: true });
    const done = await handle.status();

    expect([running.state, running.lifecycle]).toEqual([
      "running",
      { state: "running", stdinOpen: true, outputClosed: false },
    ]);
    expect([done.state, done.exitCode, done.lifecycle]).toEqual([
      "exited",
      3,
      { state: "exited", exitCode: 3, stdinOpen: false, outputClosed: true },
    ]);
  });
});
