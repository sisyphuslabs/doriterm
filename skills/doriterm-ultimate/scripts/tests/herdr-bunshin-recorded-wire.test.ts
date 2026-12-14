import { describe, expect, test } from "bun:test";
import { TerminalFrameError } from "../src/bunshin/command-errors.ts";
import {
  parseTerminalKill,
  parseTerminalLifecycle,
  parseTerminalResult,
} from "../src/bunshin/terminal-wire.ts";

const caught = (work: () => unknown): unknown => {
  try {
    return work();
  } catch (error) {
    return error;
  }
};

describe("the terminal result parser", () => {
  test("four fields are required; the counts default from lastSeq as bunshin's do", () => {
    const frame = parseTerminalResult(
      { handleId: "h1", output: "hi", state: "running", lastSeq: 7 },
      "wait_for_command result",
    );
    expect(frame).toEqual({
      handleId: "h1",
      output: "hi",
      state: "running",
      lastSeq: 7,
      truncated: false,
      omittedBytes: 0,
      totalBytes: 7,
    });
  });

  test("a result without its handle id is not a terminal result", () => {
    const error = caught(() =>
      parseTerminalResult({ output: "", state: "running", lastSeq: 0 }, "x"),
    );
    expect(error).toBeInstanceOf(TerminalFrameError);
    expect(error).toMatchObject({ message: "x is not a terminal result" });
  });

  test("every optional field is carried", () => {
    const frame = parseTerminalResult(
      {
        handleId: "h1",
        output: "",
        state: "completed",
        lastSeq: 3,
        truncated: true,
        omittedBytes: 2,
        totalBytes: 5,
        exitCode: 4,
        startedAtMs: 10,
        elapsedMs: 20,
        lifecycle: { state: "exited", exitCode: 4, stdinOpen: false, outputClosed: true },
        stdinEffect: { acceptedBytes: 3, observed: true },
      },
      "x",
    );
    expect(frame).toMatchObject({
      truncated: true,
      omittedBytes: 2,
      totalBytes: 5,
      exitCode: 4,
      startedAtMs: 10,
      elapsedMs: 20,
      lifecycle: { state: "exited", exitCode: 4 },
      stdinEffect: { acceptedBytes: 3, observed: true },
    });
  });

  test("a malformed stdinEffect is refused", () => {
    const value = { handleId: "h", output: "", state: "running", lastSeq: 0 };
    const extra = caught(() =>
      parseTerminalResult(
        { ...value, stdinEffect: { acceptedBytes: 1, observed: true, x: 1 } },
        "x",
      ),
    );
    const fractional = caught(() =>
      parseTerminalResult({ ...value, stdinEffect: { acceptedBytes: 1.5, observed: true } }, "x"),
    );
    expect([extra, fractional]).toEqual([
      new TerminalFrameError("stdinEffect"),
      new TerminalFrameError("stdinEffect"),
    ]);
  });
});

describe("the lifecycle parser", () => {
  test("each of the four shapes is accepted and absent stays absent", () => {
    const shapes: unknown[] = [
      { state: "waiting_input", stdinOpen: true, outputClosed: false },
      { state: "exited", exitCode: 0, stdinOpen: false, outputClosed: true },
      { state: "killed", stdinOpen: false, outputClosed: true },
      { state: "lost", reason: "agent_restarted", stdinOpen: false, outputClosed: false },
    ];
    const parsed: unknown[] = shapes.map((shape) => parseTerminalLifecycle(shape));
    expect(parsed).toEqual(shapes);
    expect(parseTerminalLifecycle(undefined)).toBeUndefined();
  });

  test("extra keys, an open stdin after the end and an unknown reason are refused", () => {
    const refused = [
      { state: "running", stdinOpen: true, outputClosed: false, exitCode: 0 },
      { state: "exited", exitCode: 0, stdinOpen: true, outputClosed: true },
      { state: "lost", reason: "gone", stdinOpen: false, outputClosed: false },
      { state: "paused", stdinOpen: true, outputClosed: false },
      "running",
    ].map((value) => caught(() => parseTerminalLifecycle(value)));
    expect(refused.every((error) => error instanceof TerminalFrameError)).toBe(true);
  });
});

describe("the kill result parser", () => {
  test("only task-failed / killed is a kill result", () => {
    expect(
      parseTerminalKill({ handleId: "h1", state: "task-failed", reason: "killed" }, "kill"),
    ).toEqual({ handleId: "h1", state: "task-failed", reason: "killed" });
    expect(
      caught(() => parseTerminalKill({ handleId: "h1", state: "done", reason: "killed" }, "kill")),
    ).toEqual(new TerminalFrameError("kill"));
  });
});
