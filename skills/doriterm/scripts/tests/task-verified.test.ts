import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MAX_PATHS, MAX_REPORT_BYTES, MAX_REPORTS } from "../src/task-report-doc.ts";
import { KEEP_MS, newTaskId, sealOf } from "../src/task-seal.ts";
import { taskIn, taskMesh } from "./support/task-mesh.ts";

const DONE = { state: "completed", summary: "fixed it", paths: ["/srv/out.md"] } as const;
const OTHER = {
  state: "completed",
  summary: "other words",
  paths: ["/other/place"],
  atMs: 1_000,
  from: "t1",
  seal: "0".repeat(64),
} as const;

const handedOut = async () => {
  const mesh = taskMesh();
  const { task } = await mesh.client("ay").handOut("Fix it.", { run: ["claude"], on: "bee" });
  const id = taskIn(mesh.given("bee", "t1"));
  const secret = (): string =>
    JSON.parse(readFileSync(join(mesh.homes.ay, "tasks", id), "utf8")).secret;
  return {
    mesh,
    task,
    id,
    secret,
    report: () => mesh.client("bee", "t1").report({ task: id, ...DONE }),
    result: () => mesh.client("ay").result(task),
  };
};

describe("a record that the task's ticket did not make", () => {
  const { seal: _, ...unsealed } = OTHER;
  test.each([
    ["with a wrong seal", OTHER],
    ["without a seal", unsealed],
    ["of another form", "completed"],
    ["of the older form", { proof: OTHER.seal, report: unsealed }],
  ])("%s is unknown, and none of its words are passed on", async (_name, record) => {
    const { mesh, id, result } = await handedOut();
    mesh.writeStraight("bee", id, record);

    const told = await result();

    expect(told).toMatchObject({ state: "unknown", report: undefined });
    expect(told.evidence).toContain("not made with this task's ticket");
    expect(JSON.stringify(told)).not.toMatch(/other/);
    expect(await mesh.client("ay").tasks()).toMatchObject([
      { task: `bee/${id}`, reported: "unknown" },
    ]);
  });

  test("does not keep the worker's own report out", async () => {
    const { mesh, id, report, result } = await handedOut();
    mesh.writeStraight("bee", id, { ...OTHER, ...DONE });

    expect(await report()).toMatchObject({ repeated: false });

    expect(await result()).toMatchObject({ state: "completed", report: { summary: "fixed it" } });
  });

  test("put over the worker's report is unknown again", async () => {
    const { mesh, id, report, result } = await handedOut();
    await report();
    mesh.writeStraight("bee", id, OTHER);

    expect(await result()).toMatchObject({ state: "unknown", report: undefined });
  });

  test.each(["state", "summary", "paths", "atMs", "from"] as const)(
    "is any report whose %s was changed",
    async (field) => {
      const { mesh, id, secret, result } = await handedOut();
      const changed = { state: "failed", summary: "s", paths: ["/x"], atMs: 2_000, from: "t2" };
      const made = { ...DONE, atMs: 1_000, from: "t1" };
      const sealed = { ...made, seal: sealOf(secret(), id, made) };
      mesh.writeStraight("bee", id, sealed);
      expect(await result()).toMatchObject({ state: "completed" });

      mesh.writeStraight("bee", id, { ...sealed, [field]: changed[field] });
      expect(await result()).toMatchObject({ state: "unknown" });
    },
  );

  test("is a report made for another task", async () => {
    const { mesh, secret, id, result } = await handedOut();
    const made = { ...DONE, atMs: 1_000, from: "t1" };
    mesh.writeStraight("bee", id, { ...made, seal: sealOf(secret(), newTaskId(), made) });

    expect(await result()).toMatchObject({ state: "unknown" });
  });
});

describe("what is read is held to a report's size", () => {
  const long = "x".repeat(1024 * 1024);
  test.each([
    ["a summary of 1 MiB", { summary: long }],
    ["a path of 1 MiB", { paths: [`/${long}`] }],
    ["one path too many, all short", { paths: Array(MAX_PATHS + 1).fill("/") }],
    ["500 000 paths", { paths: Array(500_000).fill("/") }],
    ["a sender of 1 MiB", { from: long }],
    ["a path that is no text", { paths: ["/a", 1] }],
  ])("%s is no report, even when it is sealed", async (_name, more) => {
    const { mesh, id, secret, report, result } = await handedOut();
    const made = { ...DONE, atMs: 1_000, from: "t1", ...more };
    mesh.writeStraight("bee", id, {
      ...made,
      seal: sealOf(secret(), id, JSON.parse(JSON.stringify(made))),
    });

    const told = await result();
    expect(told).toMatchObject({ state: "unknown", report: undefined });
    expect(JSON.stringify(told).length).toBeLessThan(1_000);

    await report();
    expect(await result()).toMatchObject({ state: "completed" });
    expect(mesh.stored("bee").length).toBeLessThan(2 * MAX_REPORT_BYTES);
  });

  test("a full document takes the next report and stays under what hc stores", async () => {
    const { mesh, report, result } = await handedOut();
    const most = { ...OTHER, summary: "\u0001".repeat(660), paths: [] };
    for (let at = 0; at < MAX_REPORTS + 20; at += 1) mesh.writeStraight("bee", newTaskId(), most);
    mesh.writeStraight("bee", "not-an-id", OTHER);

    await report();

    expect(await result()).toMatchObject({ state: "completed" });
    const { reports } = JSON.parse(mesh.stored("bee"));
    expect(Object.keys(reports)).toHaveLength(MAX_REPORTS);
    expect(Object.keys(reports)).not.toContain("not-an-id");
    expect(MAX_REPORTS * (MAX_REPORT_BYTES + 300)).toBeLessThan(1024 * 1024);
  });
});

describe("a task counts for 30 days, looked at when it is read", () => {
  test("a report that stands there past its time is expired, and all that was kept goes", async () => {
    const { mesh, id, report, result } = await handedOut();
    await report();
    mesh.state.now += KEEP_MS - 1;
    expect(await result()).toMatchObject({ state: "completed" });

    mesh.state.now += 1;
    expect(await result()).toMatchObject({ state: "expired", report: undefined });

    expect(existsSync(join(mesh.homes.ay, "tasks", id))).toBe(false);
    expect(mesh.stored("bee")).not.toContain(id);
  });

  test("a report made long before its task reads as expired too", async () => {
    const { mesh, id, secret, result } = await handedOut();
    const made = { ...DONE, atMs: 1_000 - KEEP_MS, from: "t1" };
    mesh.writeStraight("bee", id, { ...made, seal: sealOf(secret(), id, made) });

    expect(await result()).toMatchObject({ state: "expired", report: undefined });
  });

  test("a ticket past its time makes no report, and is gone", async () => {
    const { mesh, id, report } = await handedOut();
    mesh.state.now += KEEP_MS;

    await expect(report()).rejects.toMatchObject({ code: "no_ticket" });

    expect(existsSync(join(mesh.homes.bee, "tickets", id))).toBe(false);
    expect(mesh.stored("bee")).toBe("null");
  });

  test("files nobody reads go with the next task handed out", async () => {
    const { mesh } = await handedOut();
    mesh.state.now += KEEP_MS;
    await mesh.client("ay").handOut("Another.", { run: ["claude"], on: "bee" });

    expect(readdirSync(join(mesh.homes.ay, "tasks"))).toHaveLength(1);
    expect(readdirSync(join(mesh.homes.bee, "tickets"))).toHaveLength(1);
  });
});

test.each([
  "__proto__",
  "constructor",
  "../tasks",
  "r/../../x",
  "",
  `r${"0".repeat(16)}/..`,
  `R${"0".repeat(16)}`,
])("%p is no task: neither side looks for it", async (id) => {
  const { mesh } = await handedOut();
  const before = mesh.stored("bee");
  const wrong = { kind: "usage", code: "bad_task" };

  await expect(mesh.client("ay").result(`bee/${id}`)).rejects.toMatchObject(wrong);
  await expect(mesh.client("bee").report({ task: id, ...DONE })).rejects.toMatchObject(wrong);

  expect(mesh.stored("bee")).toBe(before);
});

test("the facts a task is judged by come from the asker's own file, never from the document", async () => {
  const { mesh, id, result } = await handedOut();
  mesh.put("bee", "t9", { state: "finished", exit_code: 0 });
  mesh.writeStraight("bee", id, undefined);
  mesh.writeStraight("bee", newTaskId(), { handed: { terminal: "t9", pid: 1, turn: 0 } });

  expect(await result()).toMatchObject({ address: "bee/t1", state: "unknown" });
});

test("the asker's own file is not read once others could change it", async () => {
  const { mesh, id, report, result } = await handedOut();
  await report();
  const file = join(mesh.homes.ay, "tasks", id);
  writeFileSync(file, readFileSync(file));
  chmodSync(file, 0o644);

  const told = await result();

  expect(told).toMatchObject({ state: "unknown", report: undefined });
  expect(told.evidence).toContain("others could change");
});
