import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { DoritermError } from "../src/errors.ts";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, shape, space, tab } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const NO_CONFIG = join(scratchDir(), "absent.json");

const window = () =>
  fakeCore({
    spaces: [
      space("sp-home", "Home", [tab("tb-api", "", "t1"), tab("tb-web", "old-web", "t2")]),
      space("sp-dori", "api-dori"),
      space("sp-own", "mine", [tab("tb-own", "q", "t9")]),
    ],
    terminals: [
      { address: "t1", name: "api-fix" },
      { address: "t2", name: "web" },
      { address: "t9", name: "opened-0a1b2c" },
    ],
  });

const kindOf = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof DoritermError ? error.code : String(error)),
  );

describe("ensureSpace", () => {
  test("makes the space once; a second call writes nothing", async () => {
    const core = window();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);

    const first = await workspace.ensureSpace("new-dori");
    const again = await workspace.ensureSpace("new-dori");

    expect([first.written, again.written]).toEqual([true, false]);
    expect(shape(core.value())["new-dori"]).toEqual([]);
  });
});

describe("renameSpace", () => {
  test("renames the space", async () => {
    const core = window();

    await workspaceApi(depsFor(core), NO_CONFIG).renameSpace("api-dori", "web-dori");

    expect(Object.keys(shape(core.value()))).toEqual(["Home", "web-dori", "mine"]);
  });

  test("renaming a space to its own name writes nothing", async () => {
    const core = window();

    const change = await workspaceApi(depsFor(core), NO_CONFIG).renameSpace("api-dori", "api-dori");

    expect(change.written).toBe(false);
  });

  test.each([
    ["api-dori", "Home", "ambiguous"],
    ["ghost", "x", "missing"],
    ["mine", "theirs", "protected"],
  ])("renaming %p to %p is refused with %p and nothing is written", async (from, to, kind) => {
    const core = window();
    const before = core.value();

    expect(await kindOf(workspaceApi(depsFor(core), NO_CONFIG).renameSpace(from, to))).toBe(kind);

    expect(core.value()).toEqual(before);
  });
});

describe("removeSpace", () => {
  test("removes an empty space", async () => {
    const core = window();

    await workspaceApi(depsFor(core), NO_CONFIG).removeSpace("api-dori");

    expect(Object.keys(shape(core.value()))).toEqual(["Home", "mine"]);
  });

  test.each([
    ["Home", "not_empty"],
    ["ghost", "missing"],
  ])("removing %p is refused with %p", async (name, kind) => {
    const core = window();
    const before = core.value();

    expect(await kindOf(workspaceApi(depsFor(core), NO_CONFIG).removeSpace(name))).toBe(kind);

    expect(core.value()).toEqual(before);
  });
});

describe("syncNames", () => {
  test("tabs take their terminal's name, and the person's tab keeps its own", async () => {
    const core = window();

    await workspaceApi(depsFor(core), NO_CONFIG).syncNames();

    expect(shape(core.value())).toEqual({
      Home: ["api-fix", "web"],
      "api-dori": [],
      mine: ["q"],
    });
  });

  test("a lane with a task state shows it in its tab name, and a new state renames the tab", async () => {
    const core = window();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);
    await core.rpc("terminal.label", { terminal: "t1", labels: { "dori.task-state": "working" } });

    await workspace.syncNames();
    const working = shape(core.value())["Home"];
    await core.rpc("terminal.label", { terminal: "t1", labels: { "dori.task-state": "verified" } });
    await workspace.syncNames();

    expect(working).toEqual(["api-fix [working]", "web"]);
    expect(shape(core.value())["Home"]).toEqual(["api-fix [verified]", "web"]);
  });

  test("a dry run names the renames and writes nothing", async () => {
    const core = window();
    const before = core.value();

    const change = await workspaceApi(depsFor(core), NO_CONFIG).syncNames({ dryRun: true });

    expect(change.ops).toHaveLength(2);
    expect(core.value()).toEqual(before);
  });
});
