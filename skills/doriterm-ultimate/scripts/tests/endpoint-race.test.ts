import type { UnixSocketListener } from "bun";
import { describe, expect, spyOn, test } from "bun:test";
import { existsSync, statSync } from "node:fs";
import { WIRE_VERSION } from "../src/bunshin/wire.ts";
import { endpointPaths, type EndpointPaths } from "../endpoint/paths.ts";
import { workerSocketTemp } from "../endpoint/owned-paths.ts";
import { startWorker } from "../endpoint/worker.ts";
import { virtualClock } from "./support/endpoint-rig.ts";
import { socketDir } from "./support/scratch.ts";

const PID = 1;

const start = (
  paths: EndpointPaths,
  answeringPid: number,
  left: { readonly code: number; readonly pathThere: boolean }[],
) =>
  startWorker({
    paths,
    machineId: "m1",
    tree: "test",
    clock: virtualClock().clock,
    handlers: new Map(),
    pid: PID,
    execPath: process.execPath,
    platform: process.platform,
    leave: (code) => left.push({ code, pathThere: existsSync(paths.socket) }),
    selfPing: async () => ({
      ok: true,
      kind: "ping",
      worker: {
        pid: answeringPid,
        tree: "test",
        wire: WIRE_VERSION,
        startedAtMs: 0,
        machineId: "m1",
      },
    }),
  });

describe("the race for a stale socket path", () => {
  test("a worker whose own path answers with another pid leaves with 0, the path still in place", async () => {
    const paths = endpointPaths({ XDG_STATE_HOME: socketDir() }, "");
    const left: { readonly code: number; readonly pathThere: boolean }[] = [];
    expect(await start(paths, PID + 1, left)).toBeUndefined();
    expect(left).toEqual([{ code: 0, pathThere: true }]);
    expect(existsSync(paths.store)).toBe(false);
  });

  test("a worker whose own path answers with its own pid serves", async () => {
    const paths = endpointPaths({ XDG_STATE_HOME: socketDir() }, "");
    const left: { readonly code: number; readonly pathThere: boolean }[] = [];
    const worker = await start(paths, PID, left);
    try {
      expect(worker?.info.pid).toBe(PID);
      expect(existsSync(paths.store)).toBe(true);
    } finally {
      worker?.stop(0);
    }
    expect(left).toEqual([{ code: 0, pathThere: false }]);
    expect(existsSync(paths.socket)).toBe(false);
  });
});

const isListener = (value: unknown): value is UnixSocketListener<undefined> =>
  typeof value === "object" && value !== null && "stop" in value;

// A client that finds the path must be able to talk: the socket is bound and listening under a
// temporary name before it is linked to the path, and the path is gone before the listener closes,
// so nobody meets a refused connection there (#59).
describe("the worker's socket path exists exactly while it listens", () => {
  test("the socket is bound elsewhere and the path is removed before the listener stops", async () => {
    const paths = endpointPaths({ XDG_STATE_HOME: socketDir() }, "");
    const listen = spyOn(Bun, "listen");
    let bound: string[] = [];
    let listener: unknown;
    const worker = await start(paths, PID, []).finally(() => {
      bound = listen.mock.calls.map(([options]) => ("unix" in options ? options.unix : ""));
      listener = listen.mock.results[0]?.value;
      listen.mockRestore();
    });
    const pathAtStop: boolean[] = [];
    if (isListener(listener)) {
      const realStop = listener.stop.bind(listener);
      spyOn(listener, "stop").mockImplementation((closeActiveConnections?: boolean) => {
        pathAtStop.push(existsSync(paths.socket));
        realStop(closeActiveConnections);
      });
    }
    try {
      expect(bound).toEqual([workerSocketTemp(paths.sockets, PID)]);
      expect(existsSync(bound[0] ?? "")).toBe(false);
      expect(statSync(paths.socket).isSocket()).toBe(true);
      expect(statSync(paths.socket).mode & 0o777).toBe(0o600);
    } finally {
      worker?.stop(0);
    }
    expect(pathAtStop).toEqual([false]);
    expect(existsSync(paths.socket)).toBe(false);
  });
});
