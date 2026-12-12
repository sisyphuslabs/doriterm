import { describe, expect, test } from "bun:test";
import { WIRE_VERSION } from "../src/bunshin/wire.ts";
import { list, rawOf } from "../src/json.ts";
import { callWorker } from "../endpoint/call.ts";
import { endpointPaths } from "../endpoint/paths.ts";
import { startWorker } from "../endpoint/worker.ts";
import { invokeRequest, table, virtualClock } from "./support/endpoint-rig.ts";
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
});
