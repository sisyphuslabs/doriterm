import { describe, expect, test } from "bun:test";
import { callWorker } from "../endpoint/call.ts";
import { localHandlers } from "../endpoint/handlers.ts";
import { endpointPaths } from "../endpoint/paths.ts";
import { startWorker } from "../endpoint/worker.ts";
import { servedOps } from "../src/bunshin/catalog.ts";
import { WIRE_VERSION } from "../src/bunshin/wire.ts";
import { hcClient } from "../src/hc/client.ts";
import { rawOf } from "../src/json.ts";
import type { Rpc } from "../src/rpc.ts";
import { DOCTOR_OP, machineDoctor } from "../endpoint/doctor-host.ts";
import { withDoctor } from "../endpoint/doctor.ts";
import type { Handler } from "../endpoint/ledger.ts";
import {
  freshPaths,
  invokeRequest,
  line,
  rig,
  table,
  virtualClock,
} from "./support/endpoint-rig.ts";
import { statusReply } from "./support/hc-shapes.ts";
import { socketDir } from "./support/scratch.ts";

const STARTED_AT = 1_700_000_000_000;

const doctorRig = (rpc: Rpc, extra: Record<string, Handler> = {}) => {
  const paths = freshPaths();
  const time = virtualClock(STARTED_AT + 5000);
  const info = {
    pid: 77,
    tree: "abcdef0123456789",
    wire: WIRE_VERSION,
    startedAtMs: STARTED_AT,
    machineId: "m1",
  };
  const machine = table({
    ...extra,
    [DOCTOR_OP]: () => machineDoctor({ SHELL: "/bin/sh" }, hcClient(rpc)),
  });
  const handlers = withDoctor(machine, {
    info,
    clock: time.clock,
    stateRoot: paths.state,
    storePath: paths.store,
  });
  return rig(handlers, paths);
};

const report = async (parts: ReturnType<typeof rig>) => {
  const request = invokeRequest({ op: DOCTOR_OP, effect: "read", waitMs: 1000 });
  const { reply } = await parts.dispatch(line(request));
  if (!reply.ok || reply.kind !== "invoke" || reply.outcome.state !== "terminal") {
    throw new Error(`doctor.report was not answered: ${JSON.stringify(reply)}`);
  }
  const { settled } = reply.outcome;
  if (!settled.ok) throw new Error(settled.error.message);
  return rawOf(settled.result);
};

const answering: Rpc = (method) =>
  method === "server.status"
    ? Promise.resolve({ ...statusReply(), version: "9.9.9", uptime_ms: 42 })
    : Promise.reject(new Error(`unexpected ${method}`));

describe("doctor.report on the endpoint (bunshin handlers-doctor.ts collectDoctorReport)", () => {
  test("answers bunshin's DoctorReport fields, the served ops, and the executor's own facts", async () => {
    const parts = doctorRig(answering, { work: async () => "done" });
    await parts.dispatch(line(invokeRequest({ op: "work", waitMs: 1000 })));

    const got = await report(parts);

    expect(Object.keys(got).toSorted()).toEqual(
      [
        "status",
        "os",
        "arch",
        "kernel",
        "shell",
        "sandboxAvailable",
        "capabilities",
        "cpu",
        "memTotal",
        "memFree",
        "load",
        "disk",
        "netIfaces",
        "permissions",
        "network",
        "executor",
      ].toSorted(),
    );
    expect(got).toMatchObject({
      status: "ok",
      os: process.platform,
      shell: "/bin/sh",
      sandboxAvailable: false,
      capabilities: [...servedOps(true)],
      cpu: { cores: expect.any(Number), model: expect.any(String) },
      load: [expect.any(Number), expect.any(Number), expect.any(Number)],
      network: { transferPairs: [] },
      permissions: [
        { name: "hc-core", granted: true, details: "hc 9.9.9" },
        { name: "kernel-probe", granted: true },
      ],
    });
    expect(got["executor"]).toEqual({
      tree: "abcdef0123456789",
      wire: WIRE_VERSION,
      pid: 77,
      machineId: "m1",
      startedAtMs: STARTED_AT,
      uptimeMs: 5000,
      bun: Bun.version,
      state: parts.paths.state,
      hc: { status: "reachable", version: "9.9.9", uptimeMs: 42 },
      ledger: { running: 1, done: 1, failed: 0, indeterminate: 0 },
    });
  });

  test("a core that does not answer is a warn with its reason, not a failure", async () => {
    const parts = doctorRig(() => Promise.reject(new Error("no core here")));

    const got = await report(parts);

    expect(got["status"]).toBe("warn");
    expect(got["permissions"]).toContainEqual({
      name: "hc-core",
      granted: false,
      details: "no core here",
    });
    expect(rawOf(got["executor"])["hc"]).toEqual({
      status: "unreachable",
      details: "no core here",
    });
  });

  test("a worker serves it from the local core's table, with its own tree", async () => {
    const paths = endpointPaths({ XDG_STATE_HOME: socketDir() }, "");
    const { clock } = virtualClock();
    const worker = await startWorker({
      paths,
      machineId: "m1",
      tree: "feedfacefeedface",
      clock,
      handlers: localHandlers({
        env: {},
        rpcOf: () => () => Promise.reject(new Error("no core here")),
        now: clock.now,
        recorder: { bun: process.execPath, main: "main.ts", clock },
      }),
      pid: 9,
      execPath: process.execPath,
      platform: process.platform,
      leave: () => {},
      selfPing: async () => ({ ok: true, kind: "ping", worker: { pid: 9 } }),
    });
    try {
      const request = invokeRequest({ op: DOCTOR_OP, effect: "read", waitMs: 1000 });
      const reply = rawOf(await callWorker(paths.socket, line(request), clock, 10_000));
      const settled = rawOf(rawOf(rawOf(reply["outcome"])["settled"])["result"]);

      expect(rawOf(settled["executor"])).toMatchObject({
        tree: "feedfacefeedface",
        pid: 9,
        hc: { status: "unreachable", details: "no core here" },
      });
      expect(settled["capabilities"]).toEqual([...servedOps(true)]);
    } finally {
      worker?.stop(0);
    }
  });

  test("a table without the machine half is left as it is", () => {
    const plain = table({ work: async () => 1 });
    const paths = freshPaths();
    const facts = {
      info: { pid: 1, tree: "t", wire: WIRE_VERSION, startedAtMs: 0, machineId: "m1" },
      clock: virtualClock().clock,
      stateRoot: paths.state,
      storePath: paths.store,
    };

    expect(withDoctor(plain, facts)).toBe(plain);
  });
});
