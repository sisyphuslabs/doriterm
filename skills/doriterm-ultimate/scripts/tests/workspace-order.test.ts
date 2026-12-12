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
      space("sp-home", "~", [
        tab("tb-a", "a", "t1"),
        tab("tb-b", "b", "t2"),
        tab("tb-c", "c", "t3"),
        tab("tb-q", "q", "t5"),
      ]),
      space("sp-lab", "lab", [tab("tb-x", "x", "t4")]),
      space("sp-end", "end"),
    ],
    terminals: [
      { address: "t1", name: "a" },
      { address: "t2", name: "b" },
      { address: "t3", name: "c" },
      { address: "t4", name: "x" },
      { address: "t5", name: "opened-5f" },
      { address: "t8", name: "new" },
    ],
  });

const kindOf = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof DoritermError ? error.code : String(error)),
  );

const order = (core: ReturnType<typeof window>) => Object.keys(shape(core.value()));

describe("space order", () => {
  test.each([
    [{ before: "~" }, ["works", "~", "lab", "end"]],
    [{ after: "~" }, ["~", "works", "lab", "end"]],
    [{ at: 2 }, ["~", "lab", "works", "end"]],
    [{ at: 99 }, ["~", "lab", "end", "works"]],
    [{}, ["~", "lab", "end", "works"]],
  ])("ensureSpace with %p creates it there", async (place, expected) => {
    const core = window();

    await workspaceApi(depsFor(core), NO_CONFIG).ensureSpace("works", place);

    expect(order(core)).toEqual(expected);
  });

  test("ensureSpace with a place moves an existing space there, and again writes nothing", async () => {
    const core = window();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);

    const first = await workspace.ensureSpace("end", { before: "~" });
    const again = await workspace.ensureSpace("end", { before: "~" });

    expect([first.written, again.written]).toEqual([true, false]);
    expect(order(core)).toEqual(["end", "~", "lab"]);
  });

  test("moveSpace reorders, and undo puts the space back where it was", async () => {
    const core = window();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);

    await workspace.moveSpace("end", { after: "~" });
    const moved = order(core);
    await workspace.undo();

    expect(moved).toEqual(["~", "end", "lab"]);
    expect(order(core)).toEqual(["~", "lab", "end"]);
  });

  test.each([
    ["no place", {}],
    ["two places", { before: "~", at: 1 }],
    ["itself as the neighbour", { before: "end" }],
    ["a negative index", { at: -1 }],
  ])("moveSpace with %s is a usage error and writes nothing", async (_why, place) => {
    const core = window();
    const before = core.value();

    expect(await kindOf(workspaceApi(depsFor(core), NO_CONFIG).moveSpace("end", place))).toBe(
      "usage",
    );
    expect(core.value()).toEqual(before);
  });
});

describe("tab order", () => {
  test("tabs from another space land as one block in the order given", async () => {
    const core = window();

    await workspaceApi(depsFor(core), NO_CONFIG).move(["c", "a"], "lab", { before: "x" });

    expect(shape(core.value())).toMatchObject({ "~": ["b", "q"], lab: ["c", "a", "x"] });
  });

  test.each([
    [{ at: 0 }, ["c", "a", "b", "q"]],
    [{ after: "q" }, ["a", "b", "q", "c"]],
    [{ before: "b" }, ["a", "c", "b", "q"]],
  ])("a move within its own space with %p reorders it, once each", async (place, expected) => {
    const core = window();

    await workspaceApi(depsFor(core), NO_CONFIG).move(["c"], "~", place);

    expect(shape(core.value())["~"]).toEqual(expected);
  });

  test("undo restores the exact order across both spaces", async () => {
    const core = window();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);
    const before = core.value();

    await workspace.move(["c", "x", "a"], "~", { at: 0 });
    const moved = shape(core.value())["~"];
    await workspace.undo();

    expect(moved).toEqual(["c", "x", "a", "b", "q"]);
    expect(core.value()).toEqual(before);
  });

  test("without a place, a tab already in the space stays where it is", async () => {
    const core = window();

    const change = await workspaceApi(depsFor(core), NO_CONFIG).move(["a"], "~");

    expect(change.written).toBe(false);
  });

  test("show puts the new tab at its place", async () => {
    const core = window();

    await workspaceApi(depsFor(core), NO_CONFIG).show("t8", "lab", { before: "x" });

    expect(shape(core.value())["lab"]).toEqual(["new", "x"]);
  });

  test.each([
    ["a neighbour that is being moved", { before: "a" }],
    ["a neighbour in another space", { before: "x" }],
  ])("a move anchored on %s is a usage error", async (_why, place) => {
    const core = window();

    expect(await kindOf(workspaceApi(depsFor(core), NO_CONFIG).move(["a"], "~", place))).toBe(
      "usage",
    );
  });
});

describe("the person's own tabs", () => {
  test("are refused without their words", async () => {
    const core = window();
    const before = core.value();

    expect(await kindOf(workspaceApi(depsFor(core), NO_CONFIG).move(["q"], "lab"))).toBe(
      "protected",
    );
    expect(core.value()).toEqual(before);
  });

  test("move on their words, which the journal keeps, and undo moves them back", async () => {
    const core = window();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);
    const before = core.value();
    const asked = "move q into works, above ~";

    await workspace.ensureSpace("works", { before: "~" });
    const change = await workspace.move(["q", "a"], "works", { asked });
    const moved = shape(core.value());
    const [entry] = (await workspace.history()).done.slice(-1);
    await workspace.undo();
    await workspace.undo();

    expect(change.notes).toEqual([expect.stringContaining(asked)]);
    expect(moved).toMatchObject({ works: ["q", "a"], "~": ["b", "c"] });
    expect(entry?.asked).toBe(asked);
    expect(core.value()).toEqual(before);
  });

  test("hide still refuses them, whatever was asked before", async () => {
    const core = window();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);
    await workspace.move(["q"], "lab", { asked: "put q in lab" });

    expect(await kindOf(workspace.hide("q"))).toBe("protected");
  });

  test("empty words are a usage error", async () => {
    expect(
      await kindOf(workspaceApi(depsFor(window()), NO_CONFIG).move(["q"], "lab", { asked: " " })),
    ).toBe("usage");
  });

  test("a tab whose terminal hc no longer knows is refused even on their words", async () => {
    const core = window();
    await core.rpc("terminal.rm", { terminal: "t3" });

    expect(
      await kindOf(
        workspaceApi(depsFor(core), NO_CONFIG).move(["tb-c"], "lab", { asked: "move c" }),
      ),
    ).toBe("protected");
  });
});
