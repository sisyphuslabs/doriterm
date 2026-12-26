import { describe, expect, test } from "bun:test";
import { TerminalLifecycleUnsupportedError } from "../src/bunshin/command-errors.ts";
import { BunshinError, CommandHandleLostError, CommandKilledError } from "../src/bunshin/errors.ts";
import { FakeTerminalOps, LIFECYCLE, machineError } from "./support/fake-terminal-ops.ts";

const exited = (exitCode: number) =>
  ({ state: "exited", exitCode, stdinOpen: false, outputClosed: true }) as const;
const waitingInput = { state: "waiting_input", stdinOpen: true, outputClosed: false } as const;

describe("wait()", () => {
  test("collects the whole output and the exit code", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE, { output: "a" });
    const polled = fake.called("wait_for_command");
    const waited = handle.wait();
    await polled;
    fake.clock.advance(40);
    fake.emit(id, "b");
    fake.end(id, exited(2));

    expect(await waited).toEqual({
      exitCode: 2,
      output: "ab",
      durationMs: 40,
      truncated: false,
      omittedBytes: 0,
    });
  });

  test("throws CommandKilledError when the machine reports the command killed", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE);
    fake.end(id, { state: "killed", stdinOpen: false, outputClosed: true });

    expect(await handle.wait().catch((error: unknown) => error)).toBeInstanceOf(CommandKilledError);
  });

  test("throws CommandHandleLostError with the machine's reason", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE);
    fake.end(id, {
      state: "lost",
      reason: "exit_status_unavailable",
      stdinOpen: false,
      outputClosed: true,
    });
    const error = await handle.wait().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CommandHandleLostError);
    expect(error).toMatchObject({ reason: "exit_status_unavailable" });
  });

  test("throws CommandKilledError when this handle's kill lands mid-wait, and at once after", async () => {
    const fake = new FakeTerminalOps();
    const { handle } = await fake.start([]);
    const polled = fake.called("wait_for_command");
    const waited = handle.wait().catch((error: unknown) => error);
    await polled;
    await handle.kill();
    const during = await waited;
    const after = await handle.wait().catch((error: unknown) => error);

    expect([during, after].map((error) => error instanceof CommandKilledError)).toEqual([
      true,
      true,
    ]);
    expect(fake.count("wait_for_command")).toBe(1);
  });

  test("a poll that fails after this handle's kill landed reads as the kill", async () => {
    const fake = new FakeTerminalOps();
    const { handle } = await fake.start(LIFECYCLE);
    const release = fake.hold("wait_for_command");
    fake.failNext("wait_for_command", machineError("terminal_error", "gone"));
    const waited = handle.wait().catch((error: unknown) => error);
    await handle.kill();
    release();

    expect(await waited).toBeInstanceOf(CommandKilledError);
  });
});

describe("wait({ until, timeoutSeconds })", () => {
  test("matched: the machine is asked to answer at the wanted state", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE, { state: "starting" });
    const polled = fake.called("wait_for_command");
    const waited = handle.wait({ until: ["waiting_input"] });
    await polled;
    fake.end(id, waitingInput);
    const result = await waited;

    expect([result.matched, result.reason, result.status.state]).toEqual([
      true,
      "matched",
      "waiting_input",
    ]);
    expect(fake.argsOf("wait_for_command")).toMatchObject({
      until: ["waiting_input"],
      lifecycleVersion: 1,
      yield_ms: 10_000,
    });
  });

  test("terminal: an end that was not asked for", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE);
    fake.end(id, exited(1));
    const result = await handle.wait({ until: ["waiting_input"] });

    expect([result.matched, result.reason, result.status.exitCode]).toEqual([false, "terminal", 1]);
  });

  test("its output is everything its polls read, from what the command printed at spawn", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE, { output: "a" });
    const first = fake.called("wait_for_command");
    const waited = handle.wait({ until: ["exited"] });
    await first;
    const second = fake.called("wait_for_command");
    fake.emit(id, "b");
    fake.clock.advance(10_000);
    await second;
    fake.emit(id, "c");
    fake.end(id, exited(1));
    const { status } = await waited;

    expect([status.output, status.truncated, status.totalBytes]).toEqual(["abc", false, 3]);
  });

  test("its output holds what a write() before it read and did not hand out", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE, { output: "name? " });
    fake.term(id).onStdin = (data) => `hello ${data}`;
    await handle.write("bo\n");
    fake.end(id, exited(0));
    const { status } = await handle.wait({ until: ["exited"] });

    expect(status.output).toBe("name? hello bo\n");
  });

  test("a wait that runs out with less than a poll left keeps what it read", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start(LIFECYCLE, { output: "a" });
    const polled = fake.called("wait_for_command");
    const waited = handle.wait({ until: ["exited"], timeoutSeconds: 10.1 });
    await polled;
    fake.emit(id, "b");
    const slept = fake.clock.nextSleep();
    fake.clock.advance(10_000);
    await slept;
    fake.clock.advance(100);
    const result = await waited;

    expect([result.reason, result.status.output]).toEqual(["timeout", "ab"]);
  });

  test("timeout: the poll holds no longer than what is left", async () => {
    const fake = new FakeTerminalOps();
    const { handle } = await fake.start(LIFECYCLE);
    const polled = fake.called("wait_for_command");
    const waited = handle.wait({ until: ["exited"], timeoutSeconds: 1 });
    await polled;
    const asked = fake.argsOf("wait_for_command");
    fake.clock.advance(1000);
    const result = await waited;

    expect(asked).toMatchObject({ yield_ms: 1000 });
    expect([result.matched, result.reason, result.status.state]).toEqual([
      false,
      "timeout",
      "running",
    ]);
  });

  test("less than a poll left sleeps on the clock instead of asking the machine", async () => {
    const fake = new FakeTerminalOps();
    const { handle } = await fake.start(LIFECYCLE);
    const slept = fake.clock.nextSleep();
    const waited = handle.wait({ until: ["exited"], timeoutSeconds: 0.1 });
    await slept;
    fake.clock.advance(100);
    const result = await waited;

    expect([result.reason, fake.count("wait_for_command")]).toEqual(["timeout", 0]);
  });

  test("a state already known answers without a poll", async () => {
    const fake = new FakeTerminalOps();
    const { handle } = await fake.start(LIFECYCLE);
    const result = await handle.wait({ until: ["running"], timeoutSeconds: 0 });

    expect([result.reason, fake.count("wait_for_command")]).toEqual(["matched", 0]);
  });

  test("its arguments are checked before anything is sent", async () => {
    const fake = new FakeTerminalOps();
    const { handle } = await fake.start(LIFECYCLE);
    const messages = await Promise.all(
      [
        { until: [] },
        { until: ["paused"] },
        { until: ["exited"], timeoutSeconds: -1 },
        { until: ["exited"], timeoutSeconds: Number.NaN },
        { until: ["exited"], timeoutSeconds: Number.POSITIVE_INFINITY },
        { until: ["exited"], timeout: 1 },
      ].map((options) => {
        // Arguments a caller outside TypeScript can pass.
        const call: Promise<unknown> = Reflect.apply(handle.wait, handle, [options]);
        return call.catch((error: unknown) =>
          error instanceof TypeError || error instanceof BunshinError ? error.message : error,
        );
      }),
    );

    expect(messages).toEqual([
      "until must be a nonempty array of known terminal states",
      "until must be a nonempty array of known terminal states",
      "timeoutSeconds must be 0 or more (got -1)",
      "timeoutSeconds must be 0 or more (got NaN)",
      "timeoutSeconds must be 0 or more (got Infinity)",
      "wait has no option timeout",
    ]);
    expect(fake.count("wait_for_command")).toBe(0);
  });

  test("a lifecycle wait on a machine without terminal-lifecycle:v1 is refused", async () => {
    const fake = new FakeTerminalOps();
    const { handle, id } = await fake.start([]);
    const refused = await Promise.all(
      (["waiting_input", "starting"] as const).map((state) =>
        handle.wait({ until: [state] }).catch((error: unknown) => error),
      ),
    );
    fake.end(id, exited(0));
    const plain = await handle.wait({ until: ["exited"] });

    expect(refused.map((error) => error instanceof TerminalLifecycleUnsupportedError)).toEqual([
      true,
      true,
    ]);
    expect(plain.reason).toBe("matched");
    expect(fake.argsOf("wait_for_command")).not.toHaveProperty("until");
    expect(fake.argsOf("wait_for_command")).not.toHaveProperty("lifecycleVersion");
  });
});
