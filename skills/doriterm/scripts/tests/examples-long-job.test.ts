import { describe, expect, test } from "bun:test";
import { waitForExit, waitProgram } from "../examples/long-job.ts";
import { connect } from "../sdk.ts";
import { localCore } from "./support/local-core.ts";

const started = async () => {
  const core = localCore();
  const box = await connect({ rpc: core.rpc }).machines.get("box");
  return { core, box };
};

describe("a long job", () => {
  test("ends with its exit code and its last lines", async () => {
    const { box } = await started();
    const term = await box.spawn("printf 'one\\ntwo\\nthree\\n'; exit 7", { name: "job-a" });

    const end = await waitForExit(term, { lines: 2 });

    expect(end).toMatchObject({ address: term.address, reason: "exit", exitCode: 7 });
    expect((await term.get()).pid).toBeGreaterThan(0);
    expect(end.tail).toContain("three");
    expect(end.tail).not.toContain("one");
  });

  test("a wait that checks in before the job ends is followed by another wait", async () => {
    const { core, box } = await started();
    const term = await box.spawn("read line; exit 4", { name: "job-b" });
    const first = core.nextRunning("terminal.wait");
    const ending = waitForExit(term);
    await first;
    const second = core.nextRunning("terminal.wait");
    core.expireDeadlines();
    await second;
    await term.send("go");

    expect((await ending).exitCode).toBe(4);
    expect(core.calls.filter((method) => method === "terminal.wait").length).toBe(2);
  });
});

test("a message to whoever waits does not end the wait for the job", async () => {
  const core = localCore();
  const waits = [{ ended: false, reason: "message", from: "t9", children: [] }];
  const dt = connect({
    rpc: async (method, params) =>
      (method === "terminal.wait" ? waits.shift() : undefined) ?? core.rpc(method, params),
  });
  const term = await (await dt.machines.get("box")).spawn("exit 3", { name: "job-e" });

  expect(await waitForExit(term)).toMatchObject({ reason: "exit", exitCode: 3 });
});

describe("the wait program", () => {
  test("exits 0 once the job has ended non-zero, and its line carries the job's code", async () => {
    const { box } = await started();
    const term = await box.spawn("exit 7", { name: "job-c" });

    const report = await waitProgram(term);

    expect(report.exitCode).toBe(0);
    expect(report.line).toStartWith("JOB_END ");
    expect(JSON.parse(report.line.slice("JOB_END ".length))).toMatchObject({
      address: term.address,
      reason: "exit",
      state: "finished",
      exitCode: 7,
    });
  });

  test("exits 1 when the wait ends with the job still live", async () => {
    const core = localCore();
    const blocked = { ended: false, reason: "status", status: "blocked", children: [] };
    const dt = connect({
      rpc: (method, params) =>
        method === "terminal.wait" ? Promise.resolve(blocked) : core.rpc(method, params),
    });
    const term = await (await dt.machines.get("box")).spawn("read line", { name: "job-d" });

    const report = await waitProgram(term);

    expect(report.exitCode).toBe(1);
    expect(JSON.parse(report.line.slice("JOB_END ".length))).toMatchObject({
      reason: "status",
      state: "live",
    });
    await term.kill();
  });
});
