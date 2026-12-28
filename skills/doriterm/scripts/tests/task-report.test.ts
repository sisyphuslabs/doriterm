import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MAX_PATHS, MAX_REPORT_BYTES } from "../src/task-report-doc.ts";
import { KEEP_MS } from "../src/task-seal.ts";
import { taskIn, taskMesh } from "./support/task-mesh.ts";

const DONE = { state: "completed", summary: "fixed it", paths: ["/srv/out.md"] } as const;

const handedOut = async (asker: "ay" | "bee" = "ay", on: "local" | "far" = "local") => {
  const mesh = taskMesh();
  const far = asker === "ay" ? "bee" : "ay";
  const workerSide = on === "local" ? asker : far;
  const { task, address } = await mesh
    .client(asker, "t9")
    .handOut("Fix the parser.", { run: ["claude"], ...(on === "local" ? {} : { on: far }) });
  const id = address.slice(address.lastIndexOf("/") + 1);
  return {
    mesh,
    task,
    address,
    id,
    workerSide,
    taskId: taskIn(mesh.given(workerSide, id)),
  } as const;
};

describe("a report", () => {
  test.each([
    ["ay", "local"],
    ["ay", "far"],
    ["bee", "far"],
  ] as const)(
    "from the worker %s handed a task to (%s) is read after both sides restarted",
    async (asker, on) => {
      const { mesh, task, address, id, workerSide, taskId } = await handedOut(asker, on);

      await mesh.client(workerSide, id).report({ task: taskId, ...DONE });

      expect(await mesh.client(asker).result(task)).toMatchObject({
        task,
        address,
        state: "completed",
        report: { summary: "fixed it", paths: ["/srv/out.md"], atMs: 1_000, from: id },
      });
    },
  );

  test("is accepted once: with the ticket still there another one is refused too", async () => {
    const { mesh, task, id, taskId } = await handedOut();
    const ticket = join(mesh.homes.ay, "tickets", taskId);
    const held = readFileSync(ticket);
    const worker = mesh.client("ay", id);
    expect(await worker.report({ task: taskId, ...DONE })).toMatchObject({ repeated: false });
    const stored = mesh.stored("ay");
    writeFileSync(ticket, held, { mode: 0o600 });

    await expect(
      worker.report({ task: taskId, state: "failed", summary: "no" }),
    ).rejects.toMatchObject({ kind: "wrong_state", code: "already_reported" });
    expect(await worker.report({ task: taskId, ...DONE })).toMatchObject({ repeated: true });

    expect(mesh.stored("ay")).toBe(stored);
    expect(await mesh.client("ay").result(task)).toMatchObject({ state: "completed" });
  });

  test("two at the same moment: one is accepted, the other told so", async () => {
    const { mesh, task, id, taskId } = await handedOut();

    const told = await Promise.allSettled(
      (["completed", "failed"] as const).map((state) =>
        mesh.client("ay", id).report({ task: taskId, state, summary: state }),
      ),
    );

    expect(told.map((each) => each.status).toSorted()).toEqual(["fulfilled", "rejected"]);
    const won = told[0]?.status === "fulfilled" ? "completed" : "failed";
    expect(await mesh.client("ay").result(task)).toMatchObject({
      state: won,
      report: { summary: won },
    });
  });

  test("leaves a receipt in its ticket's place, which answers the same one again and signs nothing", async () => {
    const { mesh, id, taskId } = await handedOut();
    const ticket = join(mesh.homes.ay, "tickets", taskId);
    const { secret } = JSON.parse(readFileSync(ticket, "utf8"));
    const worker = mesh.client("ay", id);
    await worker.report({ task: taskId, ...DONE });
    const stored = mesh.stored("ay");

    expect(readFileSync(ticket, "utf8")).not.toContain(secret);
    expect(await worker.report({ task: taskId, ...DONE })).toMatchObject({ repeated: true });
    await expect(worker.report({ task: taskId, ...DONE, summary: "more" })).rejects.toMatchObject({
      code: "already_reported",
    });
    expect(mesh.stored("ay")).toBe(stored);
  });

  test("is not answered as sent for 30 days after it, nor once the record is another", async () => {
    const { mesh, id, taskId } = await handedOut();
    const worker = mesh.client("ay", id);
    await worker.report({ task: taskId, ...DONE });
    const record = JSON.parse(mesh.stored("ay")).reports[taskId];

    for (const other of [
      { ...record, atMs: record.atMs + 1 },
      { ...record, seal: "0".repeat(64) },
    ]) {
      mesh.writeStraight("ay", taskId, other);
      await expect(worker.report({ task: taskId, ...DONE })).rejects.toMatchObject({
        code: "no_ticket",
      });
    }
    mesh.writeStraight("ay", taskId, record);
    expect(await worker.report({ task: taskId, ...DONE })).toMatchObject({ repeated: true });

    mesh.state.now += KEEP_MS;
    await expect(worker.report({ task: taskId, ...DONE })).rejects.toMatchObject({
      code: "no_ticket",
    });
  });

  test("without a ticket is refused, also when a record with its words stands there", async () => {
    const { mesh, id, taskId } = await handedOut();
    rmSync(join(mesh.homes.ay, "tickets", taskId));
    mesh.writeStraight("ay", taskId, { ...DONE, atMs: 1_000, from: id, seal: "0".repeat(64) });

    await expect(mesh.client("ay", id).report({ task: taskId, ...DONE })).rejects.toMatchObject({
      kind: "not_ours",
      code: "no_ticket",
    });
  });

  test("names the terminal it came from when that is not the one that got the task", async () => {
    const { mesh, task, id, taskId } = await handedOut();

    await mesh.client("ay", "t77").report({ task: taskId, ...DONE });

    expect((await mesh.client("ay").result(task)).evidence).toContain(`in t77, not in ${id}`);
  });

  test("that is too long, empty or names a relative path is refused with nothing recorded", async () => {
    const { mesh, id, taskId } = await handedOut();
    const worker = mesh.client("ay", id);
    const stored = mesh.stored("ay");

    await expect(
      worker.report({ task: taskId, state: "completed", summary: "x".repeat(MAX_REPORT_BYTES) }),
    ).rejects.toMatchObject({ kind: "too_large" });
    await expect(worker.report({ task: taskId, ...DONE, summary: " " })).rejects.toMatchObject({
      kind: "usage",
    });
    await expect(worker.report({ task: taskId, ...DONE, paths: ["out.md"] })).rejects.toMatchObject(
      {
        kind: "usage",
      },
    );

    await expect(
      worker.report({ task: taskId, ...DONE, paths: Array(MAX_PATHS + 1).fill("/a") }),
    ).rejects.toMatchObject({ kind: "too_large" });

    expect(mesh.stored("ay")).toBe(stored);
  });
});

describe("a result", () => {
  test("whose report lands while its worker's end is read is that report, not a death", async () => {
    const { mesh, task, id, taskId } = await handedOut();
    mesh.put("ay", id, { state: "finished", exit_code: 0 });
    mesh.state.onGet = async () => {
      mesh.state.onGet = undefined;
      await mesh.client("ay", id).report({ task: taskId, ...DONE });
    };

    expect(await mesh.client("ay").result(task)).toMatchObject({ state: "completed" });
  });

  test("on a machine that does not answer is unknown, and is there once it is back", async () => {
    const { mesh, task, id, taskId } = await handedOut("ay", "far");
    mesh.state.linked = false;
    await mesh.client("bee", id).report({ task: taskId, ...DONE });

    const cut = await mesh.client("ay").result(task);
    expect(cut.state).toBe("unknown");
    expect(cut.evidence).toBe("bee does not answer (unavailable)");

    mesh.state.linked = true;
    expect(await mesh.client("ay").result(task)).toMatchObject({ state: "completed" });
  });

  test("is for the user and machine that handed the task out; to all others it is unknown", async () => {
    const { mesh, taskId, id } = await handedOut("ay", "far");
    await mesh.client("bee", id).report({ task: taskId, ...DONE });

    const told = await mesh.client("bee").result(taskId);

    expect(told).toMatchObject({ state: "unknown", report: undefined, address: undefined });
    expect(told.evidence).toContain("not handed out by this user on this machine");
  });
});
