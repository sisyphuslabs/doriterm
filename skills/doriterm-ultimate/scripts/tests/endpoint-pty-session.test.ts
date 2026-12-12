import { describe, expect, test } from "bun:test";
import { HEAD_CAPACITY, TAIL_CAPACITY } from "../endpoint/pty/buffer.ts";
import { TerminalInvokeError } from "../endpoint/pty/frame.ts";
import { OUTPUT_DRAIN_MS, startSession } from "../endpoint/pty/session.ts";
import { fakeSpawner, virtualClock } from "./support/pty-fakes.ts";

const start = () => {
  const time = virtualClock();
  const fake = fakeSpawner();
  const session = startSession({
    handleId: "s1",
    argv: ["prog"],
    size: { cols: 80, rows: 24 },
    spawner: fake.spawner,
    clock: time.clock,
  });
  return { time, fake, session };
};

const invokeError = async (pending: Promise<unknown>): Promise<TerminalInvokeError> => {
  try {
    await pending;
  } catch (error) {
    if (error instanceof TerminalInvokeError) return error;
    throw error;
  }
  throw new Error("no TerminalInvokeError");
};

describe("frame waits as handlers-terminal-store.ts waits", () => {
  test("without until it answers at the first new output", async () => {
    const { time, fake, session } = start();
    const armed = time.waits();
    const pending = session.frame({});
    await armed;
    fake.emit("out");
    const frame = await pending;
    expect(frame.output).toBe("out");
    expect(frame.elapsedMs).toBe(0);
    expect(frame).toMatchObject({ handleId: "s1", state: "running", lastSeq: 3, totalBytes: 3 });
  });

  test("with a cursor, output that arrived before the request answers at once (#14)", async () => {
    const { time, fake, session } = start();
    fake.emit("READY");
    const armed = time.waits();

    const answer = await Promise.race([
      session.frame({ lastSeq: 0, yieldMs: 10_000 }).then((frame) => ({ frame })),
      armed.then((waitedMs) => ({ waitedMs })),
    ]);

    expect(answer).toMatchObject({ frame: { output: "READY", lastSeq: 5, elapsedMs: 0 } });
  });

  test("a yield below 250 ms is raised to 250 ms", async () => {
    const { time, session } = start();
    const armed = time.waits();
    const pending = session.frame({ yieldMs: 50 });
    expect(await armed).toBe(250);
    time.advance(250);
    expect((await pending).elapsedMs).toBe(250);
  });

  test("until waiting_input answers at 1000 ms of quiet with nothing else happening", async () => {
    const { time, session } = start();
    const armed = time.waits();
    const pending = session.frame({ until: ["waiting_input"], yieldMs: 10_000 });
    expect(await armed).toBe(1000);
    time.advance(1000);
    const frame = await pending;
    expect(frame.lifecycle.state).toBe("waiting_input");
    expect(frame.elapsedMs).toBe(1000);
  });

  test("until exited answers when the program exits, with its code", async () => {
    const { time, fake, session } = start();
    const armed = time.waits();
    const pending = session.frame({ until: ["exited"], yieldMs: 10_000 });
    await armed;
    fake.exit({ exitCode: 3, signal: null });
    expect(await pending).toMatchObject({ state: "completed", exitCode: 3 });
  });

  test("an empty until is refused before any wait", async () => {
    const { session } = start();
    const error = await invokeError(session.frame({ until: [] }));
    expect(error.code).toBe("malformed_input");
  });

  test("a cursor past the end is malformed_input, one before the tail is replay_gap", async () => {
    const { fake, session } = start();
    fake.emit(new Uint8Array(HEAD_CAPACITY + TAIL_CAPACITY + 10));
    fake.exit({ exitCode: 0, signal: null });
    await session.frame({ until: ["exited"] });
    expect((await invokeError(session.frame({ lastSeq: 1e9 }))).code).toBe("malformed_input");
    expect((await invokeError(session.frame({ lastSeq: 0 }))).code).toBe("replay_gap");
    expect((await session.frame({ lastSeq: HEAD_CAPACITY + TAIL_CAPACITY + 9 })).output).toBe(
      "\u0000",
    );
  });

  test("a signal is reported as 128 plus its number, a missing status as lost", async () => {
    const signalled = start();
    signalled.fake.exit({ exitCode: null, signal: 15 });
    expect((await signalled.session.frame({ until: ["exited"] })).exitCode).toBe(143);
    const unknown = start();
    unknown.fake.exit({ exitCode: null, signal: null });
    const frame = await unknown.session.frame({ until: ["lost"] });
    expect(frame.lifecycle).toMatchObject({ state: "lost", reason: "exit_status_unavailable" });
    expect(frame.state).toBe("task-failed");
  });
});

describe("write and stdinEffect as lifecycle.rs answers them", () => {
  test("ab reaches the program as exactly two bytes, with no newline", async () => {
    const { time, fake, session } = start();
    const armed = time.waits();
    const pending = session.write({ data: "ab" });
    await armed;
    time.advance(250);
    await pending;
    expect(fake.writes).toEqual([new Uint8Array([0x61, 0x62])]);
  });

  // The write's own frame is read after the wait, so a program that ends on the bytes it was sent
  // can already be exited there: stdinOpen in a write's answer is no proof the bytes arrived (#57).
  test("a write the program answers by exiting reports the exit", async () => {
    const { fake, session } = start();
    const pending = session.write({ data: "ab" });
    fake.exit({ exitCode: 0, signal: null });
    expect((await pending).lifecycle).toMatchObject({ state: "exited", stdinOpen: false });
  });

  test("expectActivityMs reports the accepted bytes and the observed echo", async () => {
    const { fake, session } = start();
    fake.echoWrites();
    const frame = await session.write({ data: "ab", expectActivityMs: 500 });
    expect(frame.stdinEffect).toEqual({ acceptedBytes: 2, observed: true });
    expect(frame.output).toBe("ab");
  });

  test("expectActivityMs with no activity fails stdin_activity_timeout carrying the frame", async () => {
    const { time, session } = start();
    const armed = time.waits();
    const pending = session.write({ data: "ab", expectActivityMs: 500 });
    await armed;
    time.advance(500);
    const error = await invokeError(pending);
    expect(error.code).toBe("stdin_activity_timeout");
    expect(error.result?.stdinEffect).toEqual({ acceptedBytes: 2, observed: false });
  });

  test("expectActivityMs on an empty write or outside 250..10000 is malformed_input", async () => {
    const { session } = start();
    expect((await invokeError(session.write({ data: "", expectActivityMs: 500 }))).code).toBe(
      "malformed_input",
    );
    expect((await invokeError(session.write({ data: "a", expectActivityMs: 100 }))).code).toBe(
      "malformed_input",
    );
  });

  test("a write after the output closed is stdin_closed", async () => {
    const { fake, session } = start();
    fake.closeOutput();
    expect((await invokeError(session.write({ data: "a" }))).code).toBe("stdin_closed");
  });

  test("a non-empty write restarts the quiet window, as bunshin-pty's quiet_since does", async () => {
    const { time, session } = start();
    time.advance(900);
    const armed = time.waits();
    const wrote = session.write({ data: "x" });
    await armed;
    time.advance(250);
    await wrote;
    const frame = await session.frame({ until: ["running", "waiting_input"] });
    expect(frame.lifecycle.state).toBe("running");
  });
});

describe("kill as loopback_terminal/kill.rs answers it", () => {
  test("a second kill gives the same answer and does not touch the process again", async () => {
    const { session, fake } = start();
    const first = await session.kill();
    const second = await session.kill();
    expect(first).toEqual({
      handleId: "s1",
      state: "task-failed",
      reason: "killed",
      lifecycle: { state: "killed", stdinOpen: false, outputClosed: true },
    });
    expect(second).toEqual(first);
    expect(fake.kills()).toBe(1);
    expect(await session.frame({})).toMatchObject({ state: "task-failed", reason: "killed" });
  });
});

describe("the end of a session", () => {
  test("ends once the exit is known and the output closed, then releases the PTY", async () => {
    const { fake, session } = start();
    fake.emit("bye");
    fake.exit({ exitCode: 0, signal: null });
    fake.closeOutput();
    const final = await session.ended;
    expect(final.lifecycle).toEqual({
      state: "exited",
      exitCode: 0,
      stdinOpen: false,
      outputClosed: true,
    });
    expect(final.view.totalBytes).toBe(3);
    expect(fake.closes()).toBe(1);
  });

  test("an output a descendant keeps open is drained for at most the drain window", async () => {
    const { time, fake, session } = start();
    const armed = time.waits();
    fake.exit({ exitCode: 0, signal: null });
    await armed;
    time.advance(OUTPUT_DRAIN_MS);
    expect((await session.ended).timing.elapsedMs).toBe(OUTPUT_DRAIN_MS);
  });
});
