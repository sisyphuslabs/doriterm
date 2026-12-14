import { describe, expect, test } from "bun:test";
import { connect } from "../sdk.ts";
import { hasCode, isKind } from "../src/errors.ts";
import { replyError } from "../src/rpc.ts";

// hc's own refusal, as a core and a relayed core both sent it (herdr-core exec.rs, Slot::take).
const FULL = {
  message: "16 execs are running already",
  data: { kind: "unavailable", hint: "try again when one is done" },
};

const failureOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => undefined,
    (error: unknown) => error,
  );

describe("a machine whose exec slots are full", () => {
  test("is exec_slots_full, kind busy and retryable, not an unreachable machine", () => {
    const error = replyError("machine.exec", FULL);

    expect(hasCode(error, "exec_slots_full")).toBe(true);
    expect(isKind(error, "busy")).toBe(true);
    expect(error.retryable).toBe(true);
    expect(error.hint).toContain("files.read");
  });

  test("a dropped link is still unreachable", () => {
    const error = replyError("machine.exec", {
      message: "the link to the machine dropped",
      data: { kind: "unavailable" },
    });

    expect(error.code).toBe("unavailable");
    expect(isKind(error, "unreachable")).toBe(true);
  });

  test("box.stats() and box.exec() raise it as the core refuses", async () => {
    const dt = connect({
      rpc: (method) =>
        method === "machine.exec"
          ? Promise.reject(replyError(method, FULL))
          : Promise.resolve({ machines: [] }),
    });
    const box = await dt.machines.get("local");

    const failures = [await failureOf(box.stats()), await failureOf(box.exec(["true"]))];

    expect(failures.map((failure) => hasCode(failure, "exec_slots_full"))).toEqual([true, true]);
  });
});
