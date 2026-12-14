import { describe, expect, test } from "bun:test";
import { TerminalInvokeError } from "../endpoint/pty/frame.ts";
import { errorReply, parseRequest } from "../endpoint/pty/protocol.ts";

describe("one request per line", () => {
  test("a request with an unknown until state is malformed_input", () => {
    expect(() => parseRequest(JSON.stringify({ kind: "frame", until: ["done"] }))).toThrow(
      "invalid terminal lifecycle options",
    );
    expect(parseRequest(JSON.stringify({ kind: "frame", until: ["exited"], lastSeq: 4 }))).toEqual({
      kind: "frame",
      until: ["exited"],
      lastSeq: 4,
    });
  });

  test("a request with a negative cursor or no data is refused", () => {
    expect(() => parseRequest(JSON.stringify({ kind: "frame", lastSeq: -1 }))).toThrow(
      "lastSeq must be a non-negative safe integer",
    );
    expect(() => parseRequest(JSON.stringify({ kind: "write" }))).toThrow("data must be a string");
    expect(() => parseRequest("not json")).toThrow("one JSON object per line");
  });

  test("a failure that carries a frame keeps it in the reply", () => {
    const result = {
      handleId: "s1",
      output: "",
      state: "running",
      lifecycle: { state: "running", stdinOpen: true, outputClosed: false },
      lastSeq: 0,
      truncated: false,
      omittedBytes: 0,
      totalBytes: 0,
      startedAtMs: 1,
      elapsedMs: 2,
    } as const;
    expect(errorReply(new TerminalInvokeError("stdin_activity_timeout", "m", { result }))).toEqual({
      ok: false,
      error: { code: "stdin_activity_timeout", message: "m", result },
    });
    expect(errorReply(new Error("boom"))).toEqual({
      ok: false,
      error: { code: "terminal_error", message: "boom" },
    });
  });
});
