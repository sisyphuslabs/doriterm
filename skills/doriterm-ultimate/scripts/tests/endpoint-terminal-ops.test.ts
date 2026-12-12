import { describe, expect, test } from "bun:test";
import { TerminalInvokeError } from "../endpoint/pty/frame.ts";
import { recordedTerminalOps } from "../endpoint/terminal-ops.ts";
import { rawOf } from "../src/json.ts";
import {
  BUN,
  endedRecording,
  fakeCore,
  fallbackOps,
  frameReply,
  freshRoots,
  MAIN,
  passingClock,
  scriptedDial,
} from "./support/terminal-ops-fakes.ts";

const setup = () => {
  const roots = freshRoots();
  const script = scriptedDial();
  const fallback = fallbackOps();
  const ops = recordedTerminalOps({
    hc: fakeCore().hc,
    roots,
    bun: BUN,
    main: MAIN,
    clock: passingClock().clock,
    dial: script.dial,
    fallback: fallback.ops,
  });
  return { roots, script, fallback, ops };
};

const failure = async (work: Promise<unknown>): Promise<TerminalInvokeError> => {
  try {
    await work;
  } catch (error) {
    if (error instanceof TerminalInvokeError) return error;
    throw error;
  }
  throw new Error("the operation did not fail");
};

describe("a live recording is asked through its socket", () => {
  test("write_stdin sends data, cursor, yield and expectActivityMs as given and answers the reply", async () => {
    const { script, ops } = setup();
    script.recorders.set("t5", () => frameReply("t5", "ab"));
    const args = { handle_id: "t5", data: "ab", last_seq: 3, yield_ms: 300, expectActivityMs: 500 };
    expect(await ops.write_stdin(args)).toEqual(frameReply("t5", "ab")["result"]);
    await ops.write_stdin({ handleId: "t5", chars: "x" });
    await ops.write_stdin({ id: "t5" });
    await ops.write_stdin({ handle_id: "t5", data: "y", yield_ms: 0 });
    expect(script.asked.map((each) => each.request)).toEqual([
      { kind: "write", data: "ab", yieldMs: 300, lastSeq: 3, expectActivityMs: 500 },
      { kind: "write", data: "x", yieldMs: 250 },
      { kind: "write", data: "", yieldMs: 1_000 },
      { kind: "write", data: "y", yieldMs: 250 },
    ]);
  });

  test("wait_for_command sends a frame request with cursor, clamped yield and until", async () => {
    const { script, ops } = setup();
    script.recorders.set("t5", () => frameReply("t5", ""));
    await ops.wait_for_command({ handle_id: "t5", last_seq: 9, until: ["waiting_input"] });
    await ops.wait_for_command({ handle_id: "t5", yield_ms: 60_000 });
    expect(script.asked.map((each) => each.request)).toEqual([
      { kind: "frame", yieldMs: 1_000, lastSeq: 9, until: ["waiting_input"] },
      { kind: "frame", yieldMs: 10_000 },
    ]);
  });

  test("kill_terminal sends a kill and answers the recorder's tombstone", async () => {
    const { script, ops } = setup();
    const tombstone = {
      handleId: "t5",
      state: "task-failed",
      reason: "killed",
      lifecycle: { state: "killed", stdinOpen: false, outputClosed: true },
    };
    script.recorders.set("t5", () => ({ ok: true, kind: "kill", result: tombstone }));
    expect(await ops.kill_terminal({ handle_id: "t5" })).toEqual(tombstone);
    expect(script.asked).toEqual([{ session: "t5", request: { kind: "kill" } }]);
  });

  test("an error reply is thrown with its code and the frame it carries", async () => {
    const { script, ops } = setup();
    const frame = {
      ...rawOf(frameReply("t5", "")["result"]),
      stdinEffect: { acceptedBytes: 1, observed: false },
    };
    script.recorders.set("t5", (request) =>
      request.kind === "write"
        ? {
            ok: false,
            error: { code: "stdin_activity_timeout", message: "no activity", result: frame },
          }
        : { ok: false, error: { code: "replay_gap", message: "evicted" } },
    );
    const timedOut = await failure(
      ops.write_stdin({ handle_id: "t5", data: "a", expectActivityMs: 300 }),
    );
    expect([timedOut.code, timedOut.message]).toEqual(["stdin_activity_timeout", "no activity"]);
    expect(rawOf(timedOut.result)).toEqual(frame);
    const gap = await failure(ops.wait_for_command({ handle_id: "t5", last_seq: 1 }));
    expect([gap.code, gap.result]).toEqual(["replay_gap", undefined]);
  });

  test("a reply that is neither a result nor an error is a terminal_error", async () => {
    const { script, ops } = setup();
    script.recorders.set("t5", () => ({ ok: "yes" }));
    expect((await failure(ops.wait_for_command({ handle_id: "t5" }))).code).toBe("terminal_error");
  });
});

describe("the socket, then the snapshot, then the fallback", () => {
  const exited = { state: "exited", exitCode: 3, stdinOpen: false, outputClosed: true } as const;

  test("a live socket wins over a snapshot of the same name", async () => {
    const { roots, script, ops } = setup();
    endedRecording(roots, "t5", "old", exited);
    script.recorders.set("t5", () => frameReply("t5", "live"));
    expect(await ops.wait_for_command({ handle_id: "t5" })).toMatchObject({ output: "live" });
  });

  test("an ended command answers frames from its snapshot, from the cursor given", async () => {
    const { roots, ops, fallback } = setup();
    endedRecording(roots, "t5", "done\n", exited);
    expect(await ops.wait_for_command({ handle_id: "t5", last_seq: 2 })).toMatchObject({
      handleId: "t5",
      output: "ne\n",
      state: "completed",
      exitCode: 3,
      lastSeq: 5,
    });
    const past = await failure(ops.wait_for_command({ handle_id: "t5", last_seq: 6 }));
    expect(past.code).toBe("malformed_input");
    expect(fallback.calls).toEqual([]);
  });

  test("a write to an ended command answers its final frame, as bunshin's store does", async () => {
    const { roots, ops } = setup();
    endedRecording(roots, "t5", "done", exited);
    expect(await ops.write_stdin({ handle_id: "t5", data: "more", last_seq: 4 })).toMatchObject({
      output: "",
      state: "completed",
      exitCode: 3,
    });
  });

  test("a kill of an ended command answers killed without a lifecycle, as bunshin's store does", async () => {
    const { roots, ops } = setup();
    endedRecording(roots, "t5", "done", exited);
    expect(await ops.kill_terminal({ handle_id: "t5" })).toEqual({
      handleId: "t5",
      state: "task-failed",
      reason: "killed",
    });
  });

  test("a handle with neither socket nor snapshot goes to the fallback with its arguments", async () => {
    const { script, ops, fallback } = setup();
    const args = { handle_id: "t9", data: "x" };
    expect(await ops.write_stdin(args)).toEqual({ fellBackTo: "write_stdin" });
    await ops.kill_terminal({ handle_id: "t9" });
    expect(fallback.calls).toEqual([
      { op: "write_stdin", args },
      { op: "kill_terminal", args: { handle_id: "t9" } },
    ]);
    expect(script.asked.map((each) => each.session)).toEqual(["t9", "t9"]);
  });
});

describe("handles that cannot name a recording", () => {
  test("an address, a path or dots go to the fallback untouched and never reach a socket", async () => {
    const { script, ops, fallback } = setup();
    for (const handle_id of ["box/t5", "../t5", "..", "a b"]) {
      const args = { handle_id, last_seq: -1 };
      expect(await ops.wait_for_command(args)).toEqual({ fellBackTo: "wait_for_command" });
      expect(fallback.calls.at(-1)?.args).toBe(args);
    }
    expect(script.asked).toEqual([]);
  });

  test("a missing handle or arguments that are not an object are malformed_input", async () => {
    const { ops, fallback } = setup();
    expect((await failure(ops.kill_terminal({}))).message).toBe("missing handleId");
    expect((await failure(ops.wait_for_command("t5"))).code).toBe("malformed_input");
    expect((await failure(ops.wait_for_command({ handle_id: "t5", until: [] }))).code).toBe(
      "malformed_input",
    );
    expect(fallback.calls).toEqual([]);
  });
});
