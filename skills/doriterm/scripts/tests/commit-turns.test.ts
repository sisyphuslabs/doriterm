import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, shape, space, tab } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const NO_CONFIG = join(scratchDir(), "absent.json");
const LANES = Array.from({ length: 12 }, (_, index) => `t${index + 10}`);

const window = (rpcGate?: Promise<void>) => {
  const spaces = [
    space(
      "sp-home",
      "Home",
      LANES.map((lane) => tab(`tb-${lane}`, lane, lane)),
    ),
  ];
  const core = fakeCore({
    spaces,
    remoteSpaces: { build: [space("sp-b", "Home", [tab("tb-b", "b", "t1")])] },
    terminals: [
      ...LANES.map((address) => ({ address, name: address })),
      { address: "build/t1", name: "b" },
    ],
    machines: [{ name: "build", state: "connected" }],
  });
  const deps = depsFor(core);
  const rpc: typeof core.rpc = async (method, params = {}) => {
    if (method === "doc.set" && params["on"] === undefined) await rpcGate;
    return core.rpc(method, params);
  };
  return { core, workspace: workspaceApi({ ...deps, rpc }, NO_CONFIG) };
};

describe("one client's window writes made at once", () => {
  test("all land, each written once", async () => {
    const { core, workspace } = window();

    await Promise.all(LANES.map((lane) => workspace.renameTab(lane, `new-${lane}`)));

    expect(shape(core.value())).toEqual({ Home: LANES.map((lane) => `new-${lane}`) });
    expect(core.calls().filter((call) => call.method === "doc.set")).toHaveLength(LANES.length);
  });

  test("a write behind one that is refused still lands", async () => {
    const { core, workspace } = window();

    const [refused, written] = await Promise.allSettled([
      workspace.renameSpace("nope", "x"),
      workspace.renameTab("t10", "new"),
    ]);

    expect(refused.status).toBe("rejected");
    expect(written.status).toBe("fulfilled");
    expect(shape(core.value())["Home"]?.[0]).toBe("new");
  });

  test("a terminal the person took while the write waited is left alone", async () => {
    const gate = Promise.withResolvers<void>();
    const { core, workspace } = window(gate.promise);
    const ahead = workspace.renameTab("t10", "new");
    const behind = workspace.renameTab("t11", "new").then(
      () => "written",
      (error: unknown) => (error instanceof Error && "code" in error ? error.code : error),
    );

    // Another machine's write does not wait, and by its end both local calls have read the list.
    await workspace.renameTab("build/t1", "there");
    core.claim("t11");
    gate.resolve();
    await ahead;

    expect(shape(core.value("build"))).toEqual({ Home: ["there"] });
    expect(await behind).toBe("protected");
  });
});
