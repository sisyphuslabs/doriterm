import { describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RESTART_EXIT_CODE, WIRE_VERSION } from "../src/bunshin/wire.ts";
import { callWorker } from "../endpoint/call.ts";
import type { Handlers } from "../endpoint/handlers.ts";
import { endpointPaths, type EndpointPaths } from "../endpoint/paths.ts";
import { realClock } from "../endpoint/clock.ts";
import { ownedPaths } from "../endpoint/owned-paths.ts";
import { IDLE_CHECK_MS, pruneTrees, TREE_KEEP_MS } from "../endpoint/tree-update.ts";
import { startWorker } from "../endpoint/worker.ts";
import { SDK_ROOT } from "../src/bunshin/endpoint-install.ts";
import { TREE_GENERATION } from "../src/bunshin/tree-generation.ts";
import { call, endpointEnv } from "./support/endpoint-procs.ts";
import { heldHandler, invokeRequest, table, virtualClock } from "./support/endpoint-rig.ts";
import { socketDir } from "./support/scratch.ts";

const OWN = "aaaa";

const treeDir = (paths: EndpointPaths, name: string): string => join(paths.endpoint, "tree", name);

const install = (
  paths: EndpointPaths,
  name: string,
  withFolder = true,
  generation: number | "none" = TREE_GENERATION,
): void => {
  if (withFolder) mkdirSync(join(treeDir(paths, name), "src", "bunshin"), { recursive: true });
  if (withFolder && generation !== "none")
    writeFileSync(
      join(treeDir(paths, name), "src", "bunshin", "tree-generation.ts"),
      `export const TREE_GENERATION = ${generation};\n`,
    );
  mkdirSync(paths.endpoint, { recursive: true });
  writeFileSync(join(paths.endpoint, "current"), `${name}\n`);
};

const boot = async (
  handlers: Handlers,
  before: (paths: EndpointPaths, now: number) => void = () => {},
) => {
  const paths = endpointPaths({ XDG_STATE_HOME: socketDir() }, "");
  const time = virtualClock();
  before(paths, time.clock.now());
  const left: number[] = [];
  const gone = Promise.withResolvers<number>();
  const worker = await startWorker({
    paths,
    machineId: "m1",
    tree: OWN,
    clock: time.clock,
    handlers,
    pid: 1,
    execPath: process.execPath,
    platform: process.platform,
    leave: (code) => {
      left.push(code);
      gone.resolve(code);
    },
  });
  if (worker === undefined) throw new Error("no worker started");
  const ask = (request: unknown) =>
    callWorker(paths.socket, JSON.stringify(request), time.clock, 60_000);
  return { paths, time, left, gone: gone.promise, worker, ask };
};

const ping = { kind: "ping", wire: WIRE_VERSION };

describe("the worker moves to a newer tree only when idle", () => {
  test("a changed current with an op running waits until that op settles, then leaves 75", async () => {
    const held = heldHandler();
    const rig = await boot(table({ work: held.handler }));
    try {
      expect(await rig.ask(invokeRequest())).toMatchObject({ outcome: { state: "in-flight" } });
      install(rig.paths, "bbbb");
      rig.time.advance(IDLE_CHECK_MS);
      expect(await rig.ask(ping)).toMatchObject({ ok: true, kind: "ping" });
      expect(rig.left).toEqual([]);
      held.resolve("done");
      expect(await rig.gone).toBe(RESTART_EXIT_CODE);
      expect(existsSync(rig.paths.socket)).toBe(false);
    } finally {
      rig.worker.stop(0);
    }
  });

  test("with nothing running, the idle tick leaves 75", async () => {
    const rig = await boot(table({}));
    try {
      install(rig.paths, "bbbb");
      rig.time.advance(IDLE_CHECK_MS);
      expect(await rig.gone).toBe(RESTART_EXIT_CODE);
      expect(existsSync(rig.paths.socket)).toBe(false);
    } finally {
      rig.worker.stop(0);
    }
  });

  test("with nothing running, the end of a request leaves 75 once its reply was sent", async () => {
    const rig = await boot(table({}));
    try {
      install(rig.paths, "bbbb");
      expect(await rig.ask(ping)).toMatchObject({ ok: true, kind: "ping" });
      expect(await rig.gone).toBe(RESTART_EXIT_CODE);
    } finally {
      rig.worker.stop(0);
    }
  });

  test.each([
    ["of a lower generation", TREE_GENERATION - 1],
    ["from before generations", "none"],
  ] as const)("a tree %s, as an older client installs, is not moved to", async (_, generation) => {
    const rig = await boot(table({}), (paths) => install(paths, OWN));
    try {
      install(rig.paths, "old", true, generation);
      rig.time.advance(IDLE_CHECK_MS);
      expect(await rig.ask(ping)).toMatchObject({ ok: true, kind: "ping" });
      expect(rig.left).toEqual([]);
      expect(readFileSync(join(rig.paths.endpoint, "current"), "utf8")).toBe(`${OWN}\n`);
    } finally {
      rig.worker.stop(0);
    }
  });

  test("a current naming a folder that does not exist, or the worker's own tree, is ignored", async () => {
    const rig = await boot(table({}));
    try {
      install(rig.paths, "cccc", false);
      rig.time.advance(IDLE_CHECK_MS);
      install(rig.paths, OWN);
      rig.time.advance(IDLE_CHECK_MS);
      expect(await rig.ask(ping)).toMatchObject({ ok: true, kind: "ping" });
      expect(rig.left).toEqual([]);
    } finally {
      rig.worker.stop(0);
    }
  });
});

describe("the prune at start", () => {
  test("keeps an old tree a client still calls through", async () => {
    const env = endpointEnv();
    const paths = endpointPaths(env, "");
    const old = new Date(Date.now() - TREE_KEEP_MS - 60_000);
    for (const name of ["cccc", "dddd"]) {
      for (const folder of ["endpoint", "src", "schema"]) {
        cpSync(join(SDK_ROOT, folder), join(treeDir(paths, name), folder), { recursive: true });
      }
      utimesSync(treeDir(paths, name), old, old);
    }
    await call(env, ping, join(treeDir(paths, "cccc"), "endpoint", "main.ts"));

    const gone = pruneTrees(ownedPaths(paths.state), OWN, realClock);

    expect(gone).toEqual(["dddd"]);
  });

  test("removes old trees and keeps the worker's own, the current one and young ones", async () => {
    const aged = (paths: EndpointPaths, name: string, mtimeMs: number): void => {
      mkdirSync(treeDir(paths, name), { recursive: true });
      utimesSync(treeDir(paths, name), mtimeMs / 1000, mtimeMs / 1000);
    };
    const rig = await boot(table({}), (paths, now) => {
      const old = now - TREE_KEEP_MS - 60_000;
      aged(paths, OWN, old);
      aged(paths, "bbbb", old);
      install(paths, "bbbb");
      aged(paths, "cccc", now - TREE_KEEP_MS + 60_000);
      aged(paths, "dddd", old);
    });
    try {
      for (const kept of [OWN, "bbbb", "cccc"])
        expect(existsSync(treeDir(rig.paths, kept))).toBe(true);
      expect(existsSync(treeDir(rig.paths, "dddd"))).toBe(false);
    } finally {
      rig.worker.stop(0);
    }
  });
});
