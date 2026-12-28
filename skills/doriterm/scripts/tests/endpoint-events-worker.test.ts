import { Database } from "bun:sqlite";
import { describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, watch, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WIRE_VERSION } from "../src/bunshin/wire.ts";
import { list, rawOf } from "../src/json.ts";
import { callWorker } from "../endpoint/call.ts";
import { endpointPaths } from "../endpoint/paths.ts";
import { startWorker } from "../endpoint/worker.ts";
import { heldHandler, invokeRequest, table, virtualClock } from "./support/endpoint-rig.ts";
import { socketDir } from "./support/scratch.ts";

describe("a worker's event feed", () => {
  test("a settled request is one job event and an accepted message one message event, read over the socket", async () => {
    const paths = endpointPaths({ XDG_STATE_HOME: socketDir() }, "");
    const time = virtualClock();
    const worker = await startWorker({
      paths,
      machineId: "m1",
      tree: "test",
      clock: time.clock,
      handlers: table({
        work: async () => "ok",
        "mesh.message": async () => ({ accepted: true, seq: 3, inboxPath: "/inbox/t.jsonl" }),
      }),
      pid: 1,
      execPath: process.execPath,
      platform: process.platform,
      leave: () => undefined,
    });
    if (worker === undefined) throw new Error("no worker started");
    const ask = (request: unknown) =>
      callWorker(paths.socket, JSON.stringify(request), time.clock, 60_000);
    try {
      const work = invokeRequest({ waitMs: 1000 });
      const message = invokeRequest({
        op: "mesh.message",
        opSeq: 1,
        args: { topic: "t", body: 1 },
        waitMs: 1000,
      });
      await ask(work);
      await ask(message);
      const reply = await ask({
        kind: "events.read",
        wire: WIRE_VERSION,
        afterSeq: 0,
        limit: 10,
        waitMs: 0,
      });
      const rows = list(rawOf(reply), "events").map((event: unknown) => [
        rawOf(event)["topic"],
        rawOf(event)["payload"],
      ]);
      expect(rows).toEqual([
        ["job", { opId: work.opId, machineId: "m1", outcome: "completed" }],
        ["message", { machineId: "m1", topic: "t", seq: 3, requesterSession: "" }],
        ["job", { opId: message.opId, machineId: "m1", outcome: "completed" }],
      ]);
    } finally {
      worker.stop(0);
    }
  });

  test("an event the log cannot take changes no answer and leaves the worker up", async () => {
    const paths = endpointPaths({ XDG_STATE_HOME: socketDir() }, "");
    const time = virtualClock();
    const worker = await startWorker({
      paths,
      machineId: "m1",
      tree: "test",
      clock: time.clock,
      handlers: table({ "mesh.message": async () => ({ accepted: true, seq: 1 }) }),
      pid: 1,
      execPath: process.execPath,
      platform: process.platform,
      leave: () => undefined,
    });
    if (worker === undefined) throw new Error("no worker started");
    const db = new Database(paths.store);
    db.run(
      "CREATE TRIGGER full BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END",
    );
    db.close();
    const told = spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const message = invokeRequest({
        op: "mesh.message",
        args: { topic: "t", body: 1 },
        waitMs: 1000,
      });

      const reply = await callWorker(paths.socket, JSON.stringify(message), time.clock, 60_000);

      expect(reply).toMatchObject({ outcome: { settled: { ok: true } } });
      expect(told.mock.calls.map(([error]) => String(error))).toEqual([
        expect.stringContaining("database or disk is full"),
        expect.stringContaining("database or disk is full"),
      ]);
    } finally {
      told.mockRestore();
      worker.stop(0);
    }
  });

  test("an op cut with its worker is a job event of the next one", async () => {
    const paths = endpointPaths({ XDG_STATE_HOME: socketDir() }, "");
    const time = virtualClock();
    const held = heldHandler();
    const up = (pid: number) =>
      startWorker({
        paths,
        machineId: "m1",
        tree: "test",
        clock: time.clock,
        handlers: table({ work: held.handler }),
        pid,
        execPath: process.execPath,
        platform: process.platform,
        leave: () => undefined,
      });
    const ask = (request: unknown) =>
      callWorker(paths.socket, JSON.stringify(request), time.clock, 60_000);
    const cut = invokeRequest();
    const first = await up(1);
    await ask(cut);
    first?.stop(0);
    const second = await up(2);

    const reply = await ask({
      kind: "events.read",
      wire: WIRE_VERSION,
      afterSeq: 0,
      limit: 10,
      waitMs: 0,
    });
    second?.stop(0);

    expect(list(rawOf(reply), "events").map((event: unknown) => rawOf(event)["payload"])).toEqual([
      { opId: cut.opId, machineId: "m1", outcome: "failed" },
    ]);
  });

  test("a worker that stays up removes final snapshots a day old", async () => {
    const paths = endpointPaths({ XDG_STATE_HOME: socketDir() }, "");
    const time = virtualClock(Date.now());
    const worker = await startWorker({
      paths,
      machineId: "m1",
      tree: "test",
      clock: time.clock,
      handlers: table({}),
      pid: 1,
      execPath: process.execPath,
      platform: process.platform,
      leave: () => undefined,
    });
    const folder = join(paths.endpoint, "pty");
    mkdirSync(folder, { recursive: true });
    const removed = Promise.withResolvers<void>();
    const watcher = watch(folder, () => {
      if (!existsSync(join(folder, "t1.json"))) removed.resolve();
    });
    writeFileSync(join(folder, "t1.json"), "{}");

    time.advance(2 * 86_400_000);
    await removed.promise;
    watcher.close();
    worker?.stop(0);

    expect(time.pending()).toBe(0);
  });
});
