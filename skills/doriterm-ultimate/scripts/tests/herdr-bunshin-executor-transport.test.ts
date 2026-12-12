import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getEventListeners } from "node:events";
import { finalizeScript, isStateRoot, treeOf } from "../src/bunshin/endpoint-install.ts";
import { endpointTransport } from "../src/bunshin/endpoint-transport.ts";
import { CapabilityUnavailableError, HubTransportError } from "../src/bunshin/errors.ts";
import { quote, type Remote } from "../src/bunshin/remote.ts";
import { WIRE_VERSION, WORKER_LABEL, WORKER_TERMINAL } from "../src/bunshin/wire.ts";
import { coreError } from "../src/errors.ts";
import { hcClient } from "../src/hc/client.ts";
import { rawOf, text } from "../src/json.ts";
import type { Rpc } from "../src/rpc.ts";
import { localCore } from "./support/local-core.ts";
import { scratchDir } from "./support/scratch.ts";

// A stand-in endpoint: `call` answers worker_down until `serve` has run once, then pings back.
const MAIN = `
const state = (process.env.XDG_STATE_HOME ?? process.env.HOME + "/.local/state") + "/herdr-bunshin/endpoint";
const up = state + "/up";
const [command] = process.argv.slice(2);
if (command === "serve") {
  await Bun.write(up, process.argv[4] ?? "");
} else {
  const request = JSON.parse(await Bun.stdin.text());
  if (request.kind === "result") {
    console.error("the endpoint broke");
    process.exit(1);
  }
  const ready = await Bun.file(up).exists();
  const worker = { pid: 1, tree: "t", wire: 1, startedAtMs: 1, machineId: ready ? await Bun.file(up).text() : "" };
  console.log(JSON.stringify(ready ? { ok: true, kind: "ping", worker } : { ok: false, error: { code: "worker_down", message: "no worker" } }));
}
`;

const sdkRoot = (): string => {
  const root = scratchDir();
  for (const [path, body] of [
    ["endpoint/main.ts", MAIN],
    ["src/a.ts", "export const a = 1;\n"],
    ["schema/hc.openrpc.json", "{}\n"],
    ["schema/other.json", "{}\n"],
    ["tests/x.ts", "export {};\n"],
    ["README.md", "x\n"],
  ] as const) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
};

const ping = { kind: "ping", wire: WIRE_VERSION } as const;

const rig = (options: { readonly noBun?: boolean; readonly nameTaken?: boolean } = {}) => {
  const core = localCore();
  const runs: Record<string, unknown>[] = [];
  const started = Promise.withResolvers<string>();
  let taken = options.nameTaken === true;
  const rpc: Rpc = async (method, params = {}) => {
    const argv = params["argv"];
    if (method === "machine.exec" && Array.isArray(argv)) {
      const line = argv.map((part) => quote(String(part))).join(" ");
      return core.rpc(method, { ...params, argv: undefined, line });
    }
    if (method === "machine.exec" && options.noBun === true) {
      return core.rpc(method, { ...params, env: { PATH: "/nonexistent" } });
    }
    if (method !== "terminal.run") return core.rpc(method, params);
    runs.push({ ...params });
    const row = rawOf(await core.rpc(method, params));
    started.resolve(text(row, "address") ?? "");
    if (taken) {
      taken = false;
      throw coreError("name_taken", "hc terminal.run: name_taken");
    }
    return row;
  };
  const remote: Remote = { hc: hcClient(rpc), on: "box", alias: "box" };
  const root = sdkRoot();
  // A retry waits for the worker terminal to end, so no real time passes between attempts.
  const factory = endpointTransport({
    root,
    schedule: (_ms, fire) => {
      void started.promise
        .then((address) => core.rpc("terminal.wait", { terminal: address }))
        .then(fire);
      return () => undefined;
    },
  });
  const pushes = (): number => core.execLines.filter((line) => line.includes("tar -xzf")).length;
  return { core, runs, remote, root, factory, pushes };
};

describe("the endpoint transport", () => {
  test("a failing retry timer cleanup still releases its abort listener", async () => {
    const { remote, root } = rig();
    const failure = new Error("cancel");
    const controller = new AbortController();
    const transport = endpointTransport({
      root,
      schedule: (_ms, fire) => {
        fire();
        return () => {
          throw failure;
        };
      },
    })(remote, "core-box");
    const result = await transport(ping, controller.signal).catch((error: unknown) => error);
    expect(result).toBe(failure);
    expect(getEventListeners(controller.signal, "abort")).toEqual([]);
  });

  test("aborting a retry delay cancels the timer and sends no second call", async () => {
    const { remote, root } = rig();
    const waiting = Promise.withResolvers<void>();
    let timerActive = false;
    let calls = 0;
    const rpc: Rpc = (method, params = {}) => {
      if (method === "machine.exec" && Array.isArray(params["argv"])) calls += 1;
      return remote.hc.callAny(method, params);
    };
    const transport = endpointTransport({
      root,
      schedule: () => {
        timerActive = true;
        waiting.resolve();
        return () => {
          timerActive = false;
        };
      },
    })({ ...remote, hc: hcClient(rpc) }, "core-box");
    const controller = new AbortController();
    const stopped = new Error("stop retry");
    const pending = transport(ping, controller.signal).catch((error: unknown) => error);
    await waiting.promise;
    controller.abort(stopped);
    expect(await pending).toBe(stopped);
    expect([timerActive, calls]).toEqual([false, 1]);
  });

  test("an aborted read cannot start a worker after an in-flight worker_down reply", async () => {
    const { remote, factory, runs } = rig();
    const controller = new AbortController();
    const failure = new Error("stopped");
    const rpc: Rpc = async (method, params = {}) => {
      const result = await remote.hc.callAny(method, params);
      if (method === "machine.exec" && Array.isArray(params["argv"])) controller.abort(failure);
      return result;
    };
    const transport = factory({ ...remote, hc: hcClient(rpc) }, "core-box");
    const result = await transport(
      { kind: "events.read", wire: WIRE_VERSION, limit: 1, waitMs: 0 },
      controller.signal,
    ).catch((error: unknown) => error);

    expect(result).toBe(failure);
    expect(runs).toEqual([]);
  });

  test("installs the tree once per hash, starts the worker on worker_down and retries", async () => {
    const { core, runs, remote, root, factory, pushes } = rig();
    const state = join(core.home("box"), ".local/state/herdr-bunshin/endpoint");

    const first = await factory(remote, "core-box")(ping);
    const again = await factory(remote, "core-box")(ping);
    const { hash } = await treeOf(root);
    const tree = join(state, "tree", hash);

    expect(first).toMatchObject({ ok: true, kind: "ping", worker: { machineId: "core-box" } });
    expect(again.ok).toBe(true);
    expect(pushes()).toBe(1);
    expect(readFileSync(join(state, "current"), "utf8")).toBe(`${hash}\n`);
    expect(
      ["endpoint/main.ts", "src/a.ts", "schema/hc.openrpc.json"].map((p) =>
        existsSync(join(tree, p)),
      ),
    ).toEqual([true, true, true]);
    expect(
      ["tests", "README.md", "schema/other.json"].map((p) => existsSync(join(tree, p))),
    ).toEqual([false, false, false]);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      name: WORKER_TERMINAL,
      on: "box",
      labels: { [WORKER_LABEL]: "worker" },
      no_parent: true,
      no_notify: true,
      outlive_parent: true,
    });
    expect(String(runs[0]?.["line"])).toContain(
      "serve --machine-id 'core-box'; [ $? -eq 75 ] || break",
    );
  });

  test("a name_taken answer means another client is starting the worker: it waits and retries", async () => {
    const { remote, factory } = rig({ nameTaken: true });

    const reply = await factory(remote, "core-box")(ping);

    expect(reply.ok).toBe(true);
  });

  test("a machine without Bun is refused directly, naming the machine", async () => {
    const { remote, factory, pushes } = rig({ noBun: true });

    const thrown = await factory(remote, "core-box")(ping).catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(CapabilityUnavailableError);
    expect(thrown instanceof Error ? thrown.message : "").toContain("box has no Bun 1.4");
    expect(pushes()).toBe(0);
  });

  test("a call that prints no reply is invocation_failed with its last stderr line", async () => {
    const { remote, factory } = rig();
    const send = factory(remote, "core-box");
    await send(ping);

    const thrown = await send({ kind: "result", wire: 1, requestId: "r", waitMs: 0 }).catch(
      (error: unknown) => error,
    );

    expect(thrown instanceof HubTransportError ? [thrown.code, thrown.message] : []).toEqual([
      "invocation_failed",
      "hub transport error [invocation_failed]: the endpoint broke",
    ]);
  });
});

describe("what the install may remove or rename", () => {
  test("only a state root that is absolute and ends in /herdr-bunshin", () => {
    expect(
      ["", "relative/herdr-bunshin", "/home/x", "/a/../herdr-bunshin", "/s/herdr-bunshin"].map(
        isStateRoot,
      ),
    ).toEqual([false, false, false, false, true]);
  });

  test("the finalize script refuses an empty or unexpected root or name before touching anything", async () => {
    const core = localCore();
    const home = core.home("box");
    const root = join(home, "state", "herdr-bunshin");
    const stage = join(root, "endpoint", "tree", ".stage-x");
    mkdirSync(stage, { recursive: true });
    writeFileSync(join(stage, "keep"), "x");
    const run = async (script: string) =>
      rawOf(await core.rpc("machine.exec", { line: script, on: "box" }));
    const cases = [
      finalizeScript("bun", "", "abc", ".stage-x"),
      finalizeScript("bun", join(home, "state"), "abc", ".stage-x"),
      finalizeScript("bun", `${home}/x/../state/herdr-bunshin`, "abc", ".stage-x"),
      finalizeScript("bun", root, "", ".stage-x"),
      finalizeScript("bun", root, "abc", "../../x"),
      finalizeScript("bun", root, "..", ".stage-x"),
    ];

    const replies = await Promise.all(cases.map(run));

    expect(replies.map((reply) => reply["code"])).toEqual([64, 64, 64, 64, 64, 64]);
    expect(
      replies.map((reply) =>
        Buffer.from(text(reply, "stderr") ?? "", "base64")
          .toString()
          .startsWith("refusing"),
      ),
    ).toEqual([true, true, true, true, true, true]);
    expect(existsSync(join(stage, "keep"))).toBe(true);
    expect(existsSync(join(root, "endpoint", "current"))).toBe(false);
  });
});
