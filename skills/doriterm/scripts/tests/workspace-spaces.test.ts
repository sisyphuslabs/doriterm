import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { viewOf } from "../src/doc.ts";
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

type Workspace = ReturnType<typeof workspaceApi>;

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

describe("a space by its id", () => {
  const unnamed = () =>
    fakeCore({
      spaces: [
        space("sp-empty", ""),
        space("sp-lanes", "", [tab("tb-api", "", "t1")]),
        space("sp-dori", "api-dori"),
      ],
      terminals: [
        { address: "t1", name: "api-fix" },
        { address: "t2", name: "web" },
      ],
    });
  const layout = (core: ReturnType<typeof unnamed>) =>
    viewOf(core.value()).map((each) => [each.id, each.name, each.tabs.length]);

  test("one of two unnamed spaces is removed, the other keeps its tab", async () => {
    const core = unnamed();

    await workspaceApi(depsFor(core), NO_CONFIG).removeSpace("sp-empty");

    expect(layout(core)).toEqual([
      ["sp-lanes", "", 1],
      ["sp-dori", "api-dori", 0],
    ]);
  });

  test("one of two unnamed spaces is renamed, and undo takes the name back", async () => {
    const core = unnamed();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);

    await workspace.renameSpace("sp-lanes", "lanes");
    const renamed = layout(core);
    await workspace.undo();

    expect(renamed[1]).toEqual(["sp-lanes", "lanes", 1]);
    expect(layout(core)[1]).toEqual(["sp-lanes", "", 1]);
  });

  test("show and move land in the space the id names and make no new one", async () => {
    const core = unnamed();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);

    await workspace.show("t2", "sp-empty");
    await workspace.move(["t1"], "sp-empty", { create: true });

    expect(layout(core)).toEqual([
      ["sp-empty", "", 2],
      ["sp-lanes", "", 0],
      ["sp-dori", "api-dori", 0],
    ]);
  });

  test("ensureSpace given the id of a space that is there makes no second one", async () => {
    const core = unnamed();

    const change = await workspaceApi(depsFor(core), NO_CONFIG).ensureSpace("sp-empty");

    expect(change.written).toBe(false);
  });

  test("a space is not renamed to another one's id", async () => {
    const workspace = workspaceApi(depsFor(unnamed()), NO_CONFIG);

    expect(await kindOf(workspace.renameSpace("api-dori", "sp-empty"))).toBe("ambiguous");
  });

  test.each([
    ["show", (ws: Workspace, id: string) => ws.show("t2", id)],
    ["move", (ws: Workspace, id: string) => ws.move(["t1"], id, { create: true })],
    ["ensureSpace", (ws: Workspace, id: string) => ws.ensureSpace(id)],
  ])("%s given the id of a space that is gone is refused and makes none", async (_name, call) => {
    const core = unnamed();
    const before = core.value();

    const gone = `spc${"0a".repeat(16)}`;
    expect(await kindOf(call(workspaceApi(depsFor(core), NO_CONFIG), gone))).toBe("missing");

    expect(core.value()).toEqual(before);
  });

  test("a space with tabs is still not removed", async () => {
    const core = unnamed();

    expect(await kindOf(workspaceApi(depsFor(core), NO_CONFIG).removeSpace("sp-lanes"))).toBe(
      "not_empty",
    );
  });

  test("the shared name is refused with the ids to pass instead", async () => {
    const refused = workspaceApi(depsFor(unnamed()), NO_CONFIG).removeSpace("");

    expect(await refused.catch((error: unknown) => error)).toMatchObject({
      code: "ambiguous",
      hint: expect.stringContaining("sp-empty, sp-lanes"),
    });
  });
});

describe("a name or folder that is not text", () => {
  // What a script in plain JavaScript passes when it puts the options where the name goes.
  const wrong = JSON.parse('{"name":"lanes","on":"local"}');

  test.each([
    ["ensureSpace", (ws: Workspace) => ws.ensureSpace(wrong)],
    ["ensureSpace folder", (ws: Workspace) => ws.ensureSpace("lanes", { folder: wrong })],
    ["ensureSpace dry run", (ws: Workspace) => ws.ensureSpace(wrong, { dryRun: true })],
    ["ensureSpace without a name", (ws: Workspace) => ws.ensureSpace(wrong.missing)],
    ["renameSpace", (ws: Workspace) => ws.renameSpace("api-dori", wrong)],
    ["renameTab", (ws: Workspace) => ws.renameTab("t1", wrong)],
    ["show into a new space", (ws: Workspace) => ws.show("t3", wrong)],
    ["show name", (ws: Workspace) => ws.show("t3", "api-dori", { name: wrong })],
    ["move into a new space", (ws: Workspace) => ws.move(["t1"], wrong, { create: true })],
    ["open name", (ws: Workspace) => ws.open("/srv/lanes", { name: wrong })],
  ])("%s is refused and nothing is written or started", async (_name, call) => {
    const core = fakeCore({
      spaces: [space("sp-home", "Home", [tab("tb-api", "", "t1")]), space("sp-dori", "api-dori")],
      terminals: [
        { address: "t1", name: "api-fix" },
        { address: "t3", name: "docs" },
      ],
    });
    const before = core.value();

    const refused = await call(workspaceApi(depsFor(core), NO_CONFIG)).catch((e: unknown) => e);

    expect(refused).toMatchObject({ code: "usage", message: expect.stringContaining("be text") });
    expect(core.value()).toEqual(before);
    expect(core.calls().map(({ method }) => method)).not.toContain("terminal.run");
  });

  test("a space that already has such a name can be renamed or removed by its id", async () => {
    const core = fakeCore({
      spaces: [
        { id: "sp-a", name: wrong, tabs: [] },
        { id: "sp-b", name: wrong, tabs: [] },
      ],
    });
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);

    await workspace.renameSpace("sp-a", "lanes");
    await workspace.removeSpace("sp-b");

    expect(core.value()["spaces"]).toEqual([{ id: "sp-a", name: "lanes", tabs: [] }]);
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
