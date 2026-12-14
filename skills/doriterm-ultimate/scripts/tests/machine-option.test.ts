// One name picks the machine everywhere (#64): `on`, as in dt.run, also in terminals.list and every
// workspace call. `machine`, the workspace calls' older name, still works.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { connect } from "../sdk.ts";
import { DoritermError } from "../src/errors.ts";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, shape, space, tab } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const NO_CONFIG = join(scratchDir(), "absent.json");

const core = () =>
  fakeCore({
    spaces: [space("sp-home", "Home", [tab("tb-1", "worker", "t1")])],
    remoteSpaces: {
      build: [space("sp-b", "Home", [tab("tb-5", "job", "t5")]), space("sp-d", "job-dori")],
    },
    terminals: [
      { address: "t1", name: "worker" },
      { address: "build/t5", name: "job" },
      { address: "build/t6", name: "old", state: "finished" },
    ],
    machines: [{ name: "build", state: "connected" }],
  });

const refusal = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof DoritermError ? [error.kind, error.code] : error),
  );

const addresses = (rows: readonly { readonly address: string }[]) => rows.map((r) => r.address);

describe("terminals.list({ on }) (#64)", () => {
  test("lists that machine's terminals only", async () => {
    const dt = connect({ rpc: core().rpc });

    expect(addresses(await dt.terminals.list({ on: "build" }))).toEqual(["build/t5"]);
    expect(addresses(await dt.terminals.list({ on: "local" }))).toEqual(["t1"]);
    expect(addresses(await dt.terminals.list({ on: "build", all: true }))).toEqual([
      "build/t5",
      "build/t6",
    ]);
  });

  test("a machine the core does not know is not_found, not an empty list", async () => {
    const dt = connect({ rpc: core().rpc });

    expect(await refusal(dt.terminals.list({ on: "nope" }))).toEqual([
      "not_found",
      "machine_unknown",
    ]);
  });
});

describe("box.terminals (#64)", () => {
  test("takes the options terminals.list takes, for its own machine", async () => {
    const box = await connect({ rpc: core().rpc }).machines.get("build");

    expect(addresses(await box.terminals({ all: true }))).toEqual(["build/t5", "build/t6"]);
  });

  test("box.terminals.list() is refused with the call to make", async () => {
    const box = await connect({ rpc: core().rpc }).machines.get("build");

    const list = () => Reflect.apply(Reflect.get(box.terminals, "list"), box.terminals, []);

    expect(await refusal(Promise.resolve().then(list))).toEqual(["usage", "wrong_name"]);
  });
});

describe("workspace calls take on (#64)", () => {
  test("spaces({ on }) reads that machine's window, as spaces({ machine }) does", async () => {
    const workspace = workspaceApi(depsFor(core()), NO_CONFIG);

    const byOn = await workspace.spaces({ on: "build" });

    expect(byOn).toEqual(await workspace.spaces({ machine: "build" }));
    expect(byOn).not.toEqual(await workspace.spaces());
  });

  test("a change with on lands in that machine's window", async () => {
    const fake = core();
    const workspace = workspaceApi(depsFor(fake), NO_CONFIG);

    await workspace.move(["tb-5"], "job-dori", { on: "build" });
    await workspace.renameSpace("Home", "main", { on: "build" });

    expect(shape(fake.value("build"))).toEqual({ main: [], "job-dori": ["job"] });
    expect(Object.keys(shape(fake.value()))).toEqual(["Home"]);
  });

  test("on and machine naming different machines is refused before anything is read", async () => {
    const fake = core();
    const workspace = workspaceApi(depsFor(fake), NO_CONFIG);

    expect(await refusal(workspace.syncNames({ on: "build", machine: "local" }))).toEqual([
      "usage",
      "conflicting_options",
    ]);
    expect(fake.calls()).toEqual([]);
  });
});
