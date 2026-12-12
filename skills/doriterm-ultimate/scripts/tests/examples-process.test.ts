import { describe, expect, test } from "bun:test";
import { etimeSeconds, processInfo } from "../examples/process.ts";
import { connect } from "../sdk.ts";
import { hasCode } from "../src/errors.ts";
import { fakeCore } from "./support/fake-core.ts";
import { localCore } from "./support/local-core.ts";

const localBox = () => connect({ rpc: localCore().rpc }).machines.get("box");

describe("a pid on a machine", () => {
  test("a running pid is alive, with its command and how long it has run", async () => {
    const box = await localBox();

    const info = await processInfo(box, process.pid);

    expect(info.alive).toBe(true);
    if (info.alive) {
      expect(info.command).toContain("bun");
      expect(info.elapsedSeconds).toBeGreaterThanOrEqual(0);
    }
  });

  test("a pid whose process has exited is not alive", async () => {
    const box = await localBox();
    const gone = Number((await box.exec("echo $$")).stdout.trim());

    expect(await processInfo(box, gone)).toEqual({ alive: false });
  });

  test("ps failing for another reason is bad_reply, not a dead process", async () => {
    const core = fakeCore({
      machines: [{ name: "box", state: "connected" }],
      exec: () => ({ code: 2, stdout: "", stderr: "", ms: 1 }),
    });
    const box = await connect({ rpc: core.rpc }).machines.get("box");

    const failure = await processInfo(box, 42).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(hasCode(failure, "bad_reply")).toBe(true);
  });

  test("ps's elapsed time reads the same with or without days and hours", () => {
    expect(["05:06", "02:03:04", "1-02:03:04", "01-23:26:26"].map(etimeSeconds)).toEqual([
      306, 7384, 93784, 170786,
    ]);
  });
});
