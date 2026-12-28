import { describe, expect, test } from "bun:test";
import {
  BunshinSessionError,
  CapabilityUnavailableError,
  TaskContextRequiredError,
} from "../src/bunshin/errors.ts";
import { computeWireOpId } from "../src/bunshin/op-id.ts";
import type { EndpointRequest, InvokeRequest } from "../src/bunshin/wire.ts";
import { rawOf, type Raw } from "../src/json.ts";
import { fakeEndpoint } from "./support/fake-endpoint.ts";
import { localCore } from "./support/local-core.ts";

const WHOLE = { sizeBytes: 2, truncated: false, bytes: { kind: "full", base64: "aGk=" } };

const taskMachine = async (read: Raw = WHOLE) => {
  const endpoint = fakeEndpoint("core-box", {
    "fs.read": () => ({ path: "/f", readonly: false, ...read }),
    "fs.write": () => ({ path: "/f", bytesWritten: 2 }),
    shell: () => ({
      signal: null,
      stderr: "",
      stdout: "ok\n",
      exitCode: 0,
      timedOut: false,
      truncated: false,
      durationMs: 3,
    }),
  });
  const core = localCore(
    [{ name: "box" }],
    {},
    {
      executor: "auto",
      transport: endpoint.factory,
      now: () => endpoint.clock.now,
    },
  );
  const box = await core.bunshin.machines.get("box");
  return { endpoint, box, task: box.withTask("task-a") };
};

const invokes = (requests: readonly EndpointRequest[]): InvokeRequest[] =>
  requests.filter((request): request is InvokeRequest => request.kind === "invoke");

describe("a task-scoped machine", () => {
  test("sends each op with the task, its wire ordinal and bunshin's wire op id", async () => {
    const { endpoint, task } = await taskMachine();

    const read = await task.files.read("/f", { limitBytes: 10 });
    const stepped = await task.step("pick", (c) => c.opSeq);
    await task.files.write("/f", "hi");
    await task.exec("echo ok");
    const sent = invokes(endpoint.requests);

    expect([read, stepped]).toEqual(["hi", 0]);
    expect(sent.map((r) => [r.op, r.opSeq, r.taskId, r.taskScoped, r.effect])).toEqual([
      ["fs.read", 0, "task-a", true, "read"],
      ["fs.write", 1, "task-a", true, "mutate"],
      ["shell", 2, "task-a", true, "mutate"],
    ]);
    expect(sent.map((r) => r.args)).toEqual([
      { path: "/f", limit_bytes: 10, offload: "never" },
      { path: "/f", bytes: "aGk=", create_parent_dirs: true },
      { command: "echo ok" },
    ]);
    expect(sent.map((r) => r.opId)).toEqual(
      sent.map((r) => computeWireOpId("core-box", "task-a", r.opSeq, r.op, r.args)),
    );
    expect(sent.every((r) => /^hb1\.core-box\.[0-9a-f-]{36}$/.test(r.requestId))).toBe(true);
    expect(task.taskJournal().map((entry) => entry.opSeq)).toEqual([0]);
  });

  test("a truncated read is refused as bunshin's composed read refuses it", async () => {
    const endpoint = fakeEndpoint("core-box", {
      "fs.read": () => ({
        path: "/f",
        sizeBytes: 9,
        readonly: false,
        truncated: true,
        bytes: { kind: "truncated", headBase64: "", tailBase64: "" },
      }),
    });
    const core = localCore(
      [{ name: "box" }],
      {},
      { executor: "auto", transport: endpoint.factory },
    );
    const task = (await core.bunshin.machines.get("box")).withTask("t");

    const cause = await task.files
      .readBytes("/f", { limitBytes: 4 })
      .catch((error: unknown) => (error instanceof BunshinSessionError ? error.cause : error));

    expect(cause instanceof Error ? cause.name : "").toBe("ReadLimitError");
  });

  test("a file above what a task reads is refused with the limit that applied and the way around", async () => {
    const most = 10 * 1024 * 1024;
    const cut = {
      truncated: true,
      bytes: { kind: "truncated", head: "aGk=", tail: "aGk=" },
      sizeBytes: most + 1,
    };
    const { endpoint, task } = await taskMachine(cut);

    for (const read of [
      () => task.files.readBytes("/f"),
      () => task.files.read("/f", { limitBytes: 2 * most }),
    ]) {
      const error = await read().catch((thrown: unknown) => thrown);
      const cause = error instanceof BunshinSessionError ? error.cause : error;
      expect(error).toMatchObject({ kind: "too_large", code: "read_limit" });
      expect(cause).toMatchObject({ limitBytes: most, hint: expect.stringContaining("withTask") });
    }
    expect(invokes(endpoint.requests).map((r) => rawOf(r.args)["limit_bytes"])).toEqual([
      undefined,
      most,
    ]);
  });

  test("refuses what the executor does not carry yet, directly, and sends nothing", async () => {
    const { endpoint, task } = await taskMachine();

    const refused = await Promise.all(
      [
        task.spawn("sleep 1"),
        task.exec_command({ cmd: "true" }),
        task.invoke("kill_terminal", { handle_id: "t1" }),
      ].map((work) => work.catch((error: unknown) => error)),
    );

    expect(refused.every((error) => error instanceof CapabilityUnavailableError)).toBe(true);
    expect(endpoint.requests).toEqual([]);
  });

  test("content larger than one exec input carries is refused before it is sent", async () => {
    const { endpoint, task } = await taskMachine();

    const refused = await task.files
      .write("/big", new Uint8Array(7 * 1024 * 1024))
      .catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(CapabilityUnavailableError);
    expect(endpoint.requests).toEqual([]);
  });

  test("withTask on a task machine starts a fresh context", async () => {
    const { endpoint, task } = await taskMachine();

    await task.exec("echo ok");
    await task.withTask("task-b").exec("echo ok");

    expect(invokes(endpoint.requests).map((r) => [r.taskId, r.opSeq])).toEqual([
      ["task-a", 0],
      ["task-b", 0],
    ]);
  });
});

describe("an unbound machine", () => {
  test("step rejects TaskContextRequiredError with bunshin's message", async () => {
    const { box } = await taskMachine();

    const thrown = await box.step("x", () => 1).catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(TaskContextRequiredError);
    expect(thrown instanceof Error ? thrown.message : "").toBe(
      "step() requires a task context; call machine.withTask(taskId) first",
    );
  });

  test("withTask with the executor off is refused directly", async () => {
    const core = localCore();
    const box = await core.bunshin.machines.get("box");

    expect(() => box.withTask("t")).toThrow(CapabilityUnavailableError);
  });
});
