import { describe, expect, test } from "bun:test";
import { connect } from "../sdk.ts";
import { coreError } from "../src/errors.ts";
import { rawOf } from "../src/json.ts";
import type { Rpc } from "../src/rpc.ts";
import { doritermSurface } from "../surface/index.ts";
import { runCli } from "../vendor/surface/cli.ts";
import { mcpHandler } from "../vendor/surface/mcp.ts";
import { fakeCore } from "./support/fake-core.ts";
import { terminalRow } from "./support/hc-shapes.ts";
import { stoppedRows } from "./support/stopped-rows.ts";

const MACHINES = [
  { name: "box", state: "connected" },
  { name: "asleep", state: "unreachable" },
];

const cli = async (argv: readonly string[], code = 0) => {
  const core = fakeCore({
    terminals: [{ address: "t3", name: "agent" }],
    machines: MACHINES,
    exec: () => ({ code }),
  });
  const out: string[] = [];
  const err: string[] = [];
  const exit = await runCli(doritermSurface(connect({ rpc: core.rpc })), argv, {
    out: (text) => out.push(text),
    err: (text) => err.push(text),
  });
  const sent = (method: string) => core.calls().find((each) => each.method === method)?.params;
  return { exit, out: out.join("\n"), err: err.join("\n"), sent };
};

test("sessions restore exits 1 when a session was not restored", async () => {
  const stopped = terminalRow("t4", { argv: ["omo"], state: "finished", reason: "server_stop" });
  const core = fakeCore({
    answers: {
      ...stoppedRows(() => [stopped]),
      "terminal.run": () => {
        throw coreError("spawn_failed", "no such folder");
      },
    },
  });
  const out: string[] = [];

  const exit = await runCli(
    doritermSurface(connect({ rpc: core.rpc })),
    ["sessions", "restore", "--addresses", "t4"],
    { out: (text) => out.push(text), err: () => undefined },
  );

  expect([exit, out.join("")]).toEqual([1, expect.stringContaining("no such folder")]);
});

test("sessions restore --again starts one whose earlier restore never told how it went", async () => {
  const labels = { "dori.restore/x": "starting" };
  const row = { argv: ["omo"], state: "finished", reason: "server_stop", labels };
  const core = fakeCore({ answers: stoppedRows(() => [terminalRow("t4", row)]) });
  const surface = doritermSurface(connect({ rpc: core.rpc }));
  const restore = (...more: readonly string[]) =>
    runCli(surface, ["sessions", "restore", "--addresses", "t4", ...more], {
      out: () => undefined,
      err: () => undefined,
    });

  expect([await restore(), await restore("--again")]).toEqual([1, 0]);
});

describe("the exit code of machines exec", () => {
  const exec = ["machines", "exec", "--command", "true", "--on"];

  test("is 0 when the command ran everywhere and succeeded", async () => {
    expect((await cli([...exec, "box"])).exit).toBe(0);
  });

  test.each([
    ["a machine is unknown", [...exec, "box", "--on", "nosuch"], "nosuch"],
    ["a machine was skipped", [...exec, "box", "--on", "asleep"], "asleep"],
  ])("is 1 when %s, and the whole result is still printed", async (_why, argv, named) => {
    const done = await cli(argv);
    expect(done).toMatchObject({ exit: 1, err: "" });
    expect(Object.keys(JSON.parse(done.out))).toEqual(["fulfilled", "rejected", "skipped"]);
    expect(done.out).toContain(named);
  });

  test("is 1 when the command failed", async () => {
    const done = await cli([...exec, "box"], 3);
    expect(done.exit).toBe(1);
    expect(done.out).toContain('"exitCode": 3');
  });
});

describe("flags take the values their help shows", () => {
  test("hc terminal send --if idle", async () => {
    const send = ["hc", "terminal", "send", "--terminal", "t3", "--text", "x"];
    const done = await cli([...send, "--if", "idle"]);
    expect(done.sent("terminal.send")).toMatchObject({ if: "idle" });
  });

  test("hc machine exec --input is the command's stdin", async () => {
    const done = await cli(["hc", "machine", "exec", "--argv", "cat", "--input", "aGk="]);
    expect(done).toMatchObject({ exit: 0, err: "" });
    expect(done.sent("machine.exec")).toEqual({ argv: ["cat"], input: "aGk=" });
  });
});

describe("a cancelled MCP call", () => {
  test.each([
    ["machines_exec", { command: "sleep 600" }],
    ["hc_machine_exec", { argv: ["sleep", "600"] }],
  ])("%s hangs up on hc and gets no reply", async (name, args) => {
    const started = Promise.withResolvers<AbortSignal | undefined>();
    const core = fakeCore({});
    const rpc: Rpc = (method, params, signal) => {
      if (method !== "machine.exec") return core.rpc(method, params);
      started.resolve(signal);
      const { promise, reject } = Promise.withResolvers<never>();
      signal?.addEventListener("abort", () => reject(signal.reason));
      return promise;
    };
    const handler = mcpHandler(doritermSurface(connect({ rpc })));
    const connection = { legacy: "2025-11-25" };
    const reply = handler.handle(
      { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name, arguments: args } },
      connection,
    );
    const signal = await started.promise;
    await handler.handle(
      { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 7 } },
      connection,
    );
    expect(signal?.aborted).toBe(true);
    expect(rawOf(await reply)).toEqual({});
  });
});
