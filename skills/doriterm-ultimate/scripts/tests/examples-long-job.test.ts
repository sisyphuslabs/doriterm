import { describe, expect, test } from "bun:test";
import { JOB_LABEL, startJob, stopJob, waitForExit, waitProgram } from "../examples/long-job.ts";
import { connect } from "../sdk.ts";
import { isKind } from "../src/errors.ts";
import { fakeCore } from "./support/fake-core.ts";
import { localCore } from "./support/local-core.ts";

const started = async () => {
  const core = localCore();
  const box = await connect({ rpc: core.rpc }).machines.get("box");
  return { core, box };
};

describe("a long job", () => {
  test("ends with its exit code and its last lines", async () => {
    const { box } = await started();
    const term = await startJob(box, "job-a", "printf 'one\\ntwo\\nthree\\n'; exit 7");

    const end = await waitForExit(term, { lines: 2 });

    expect(end).toMatchObject({ address: term.address, reason: "exit", exitCode: 7 });
    expect((await term.get()).pid).toBeGreaterThan(0);
    expect(end.tail).toContain("three");
    expect(end.tail).not.toContain("one");
  });

  test("a wait that checks in before the job ends is followed by another wait", async () => {
    const { core, box } = await started();
    const term = await startJob(box, "job-b", "read line; exit 4");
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

describe("the wait program", () => {
  test("exits 0 once the job has ended non-zero, and its line carries the job's code", async () => {
    const { box } = await started();
    const term = await startJob(box, "job-c", "exit 7");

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
    const term = await startJob(await dt.machines.get("box"), "job-d", "read line");

    const report = await waitProgram(term);

    expect(report.exitCode).toBe(1);
    expect(JSON.parse(report.line.slice("JOB_END ".length))).toMatchObject({
      reason: "status",
      state: "live",
    });
    await term.kill();
  });
});

describe("stopping a job by name", () => {
  const jobs = (extra: readonly { readonly address: string; readonly name: string }[] = []) =>
    fakeCore({
      terminals: [
        { address: "build/t1", name: "job-a", labels: { [JOB_LABEL]: "job-a" } },
        { address: "build/t2", name: "job-a", labels: { [JOB_LABEL]: "job-a" }, state: "finished" },
        { address: "t9", name: "job-b", labels: { [JOB_LABEL]: "job-b" } },
        ...extra.map((each) => ({ ...each, labels: { [JOB_LABEL]: "job-a" } })),
      ],
    });

  test("closes every terminal of that job, live or finished, and no other", async () => {
    const core = jobs();

    const stopped = await stopJob(connect({ rpc: core.rpc }), "job-a");

    expect(stopped).toEqual(["build/t1", "build/t2"]);
    expect(core.addresses()).toEqual(["t9"]);
  });

  test("a terminal of the person's that carries the label is refused, not closed", async () => {
    const core = jobs([{ address: "t5", name: "opened-3" }]);

    const failure = await stopJob(connect({ rpc: core.rpc }), "job-a").then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(isKind(failure, "protected")).toBe(true);
    expect(core.addresses()).toContain("t5");
  });
});
