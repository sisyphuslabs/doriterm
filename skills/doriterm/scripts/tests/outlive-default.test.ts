import { describe, expect, test } from "bun:test";
import { runShell } from "../src/bunshin/shell.ts";
import { hcClient } from "../src/hc/client.ts";
import type { Raw } from "../src/json.ts";
import { machineFor } from "../src/machine.ts";
import { connect } from "../sdk.ts";
import { doritermSurface } from "../surface/index.ts";
import { mcpHandler } from "../vendor/surface/mcp.ts";
import { fakeCore, type FakeCore } from "./support/fake-core.ts";
import { terminalRow } from "./support/hc-shapes.ts";
import { localCore } from "./support/local-core.ts";

const core = (): FakeCore => fakeCore({ answers: { "terminal.run": () => terminalRow("t9", {}) } });

const runs = (fake: FakeCore): readonly Raw[] =>
  fake.calls().flatMap((call) => (call.method === "terminal.run" ? [call.params] : []));

const STARTS: readonly {
  readonly entry: string;
  readonly start: (fake: FakeCore) => Promise<unknown>;
}[] = [
  { entry: "dt.run", start: (fake) => connect({ rpc: fake.rpc }).run("make") },
  { entry: "box.spawn", start: (fake) => machineFor(fake.rpc, "local").spawn("make") },
  {
    entry: "dt.hc.terminal.run",
    start: (fake) => connect({ rpc: fake.rpc }).hc.terminal.run({ line: "make" }),
  },
  {
    entry: "dt.hc.callAny",
    start: (fake) => connect({ rpc: fake.rpc }).hc.callAny("terminal.run", { line: "make" }),
  },
  {
    entry: "the hc_terminal_run tool",
    start: (fake) =>
      mcpHandler(doritermSurface(connect({ rpc: fake.rpc }))).handle(
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "hc_terminal_run", arguments: { line: "make" } },
        },
        { legacy: "2025-11-25" },
      ),
  },
];

describe("a terminal started through the SDK outlives the agent that started it", () => {
  test.each(STARTS)("$entry asks hc for outlive_parent", async ({ start }) => {
    const fake = core();

    await start(fake);

    expect(runs(fake)).toEqual([expect.objectContaining({ line: "make", outlive_parent: true })]);
  });

  test("herdr-bunshin spawn asks hc for outlive_parent", async () => {
    const local = localCore();
    const box = await local.bunshin.machines.get("box");

    const handle = await box.spawn("sleep 60");
    await handle.kill();

    expect(local.sent[local.calls.indexOf("terminal.run")]).toMatchObject({ outlive_parent: true });
  });

  test("herdr-bunshin shell past hc's exec cap asks hc for outlive_parent", async () => {
    const local = localCore([{ name: "box" }]);

    const remote = { hc: hcClient(local.rpc), on: "box", alias: "box" };

    await runShell(remote, "true", { timeoutMs: 700_000 });

    expect(local.sent[local.calls.indexOf("terminal.run")]).toMatchObject({ outlive_parent: true });
  });
});

describe("a caller that wants die-with-parent says so", () => {
  test("dt.run with outliveParent false sends false", async () => {
    const fake = core();

    await connect({ rpc: fake.rpc }).run("make", { outliveParent: false });

    expect(runs(fake)).toEqual([expect.objectContaining({ outlive_parent: false })]);
  });

  test("hc.terminal.run with outlive_parent false sends false", async () => {
    const fake = core();

    await hcClient(fake.rpc).terminal.run({ line: "make", outlive_parent: false });

    expect(runs(fake)).toEqual([expect.objectContaining({ outlive_parent: false })]);
  });
});
