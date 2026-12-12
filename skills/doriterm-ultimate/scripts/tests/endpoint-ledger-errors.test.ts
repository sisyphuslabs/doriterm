import { describe, expect, test } from "bun:test";
import { invokeRequest, line, rig, table } from "./support/endpoint-rig.ts";

describe("an error's own code", () => {
  const settledError = async (error: unknown) => {
    const parts = rig(table({ work: () => Promise.reject(error) }));
    const { reply } = await parts.dispatch(line(invokeRequest({ waitMs: 1000 })));
    return reply.ok && reply.kind === "invoke" && reply.outcome.state === "terminal"
      ? reply.outcome.settled
      : undefined;
  };

  test("an own string code travels as data.code beside name and message", async () => {
    const coded = Object.assign(new Error("handle is gone"), { code: "unknown_handle" });
    coded.name = "TerminalInvokeError";
    expect(await settledError(coded)).toEqual({
      ok: false,
      error: {
        code: "invocation_failed",
        name: "TerminalInvokeError",
        message: "handle is gone",
        data: { code: "unknown_handle" },
      },
    });
  });

  test("a coded error's own frame travels as data.result, so the caller keeps it", async () => {
    const frame = { handleId: "t1", output: "", lastSeq: 0 };
    const timedOut = Object.assign(new Error("no activity"), {
      code: "stdin_activity_timeout",
      result: frame,
    });
    const settled = await settledError(timedOut);
    expect(settled?.ok === false && settled.error.data).toEqual({
      code: "stdin_activity_timeout",
      result: frame,
    });
  });

  test("an error with no own string code carries no data", async () => {
    const numbered = Object.assign(new Error("n"), { code: 7 });
    for (const error of [new Error("plain"), numbered]) {
      const settled = await settledError(error);
      expect(settled?.ok === false && settled.error.data).toBeUndefined();
    }
  });
});
