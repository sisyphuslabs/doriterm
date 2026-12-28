import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { DoritermError } from "../src/errors.ts";
import { isRaw, list, rawOf, type Raw } from "../src/json.ts";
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
    ],
    terminals: [
      { address: "t1", name: "a" },
      { address: "t2", name: "b" },
      { address: "t3", name: "c" },
      { address: "t5", name: "opened-5f" },
      { address: "t8", name: "new" },
      { address: "t7", name: "newer" },
      { address: "t9", name: "opened-9f" },
    ],
  });

type Core = ReturnType<typeof window>;

const rootOf = (core: Core, id: string): Raw => {
  const tabs = list(core.value(), "spaces").flatMap((each) => list(rawOf(each), "tabs"));
  return rawOf(rawOf(tabs.find((each) => isRaw(each) && each["id"] === id))["root"]);
};

const drawn = (node: Raw): string => {
  const content = rawOf(node["content"]);
  if (node["type"] === "block") return String(content["terminal"]);
  const children = list(node, "children").map((child) => {
    const weight = rawOf(rawOf(child)["size"])["weight"];
    return `${drawn(rawOf(child))}${typeof weight === "number" ? `@${weight}` : ""}`;
  });
  return `${String(node["type"])}(${children.join(", ")})`;
};

const kindOf = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof DoritermError ? error.code : String(error)),
  );

const api = (core: Core) => workspaceApi(depsFor(core), NO_CONFIG);

describe("split", () => {
  test.each([
    ["right", "row(t1@0.5, t8@0.5)"],
    ["left", "row(t8@0.5, t1@0.5)"],
    ["down", "row(column(t1, t8))"],
    ["up", "row(column(t8, t1))"],
  ] as const)("split %s puts the new pane there, half and half", async (side, expected) => {
    const core = window();

    await api(core).split("t1", "t8", { side });

    expect(drawn(rootOf(core, "tb-a"))).toBe(expected);
  });

  test("splitting again along the same line halves the pane that was split", async () => {
    const core = window();
    const workspace = api(core);

    await workspace.split("t1", "t8");
    await workspace.split("t8", "t7");

    expect(drawn(rootOf(core, "tb-a"))).toBe("row(t1@0.5, t8@0.25, t7@0.25)");
  });

  test("undo takes the split back exactly", async () => {
    const core = window();
    const workspace = api(core);
    const before = core.value();

    await workspace.split("t1", "t8", { side: "down" });
    await workspace.undo();

    expect(core.value()).toEqual(before);
  });

  test("a side or an axis that is none is refused", async () => {
    const core = window();
    const before = core.value();
    const options: object = { side: "middle" };

    expect(await kindOf(api(core).split("t1", "t8", options))).toBe("bad_choice");
    expect(await kindOf(api(core).movePane("t1", "t2", options))).toBe("bad_choice");
    const axis: object = { axis: "middle" };
    expect(await kindOf(api(core).resizePane("t1", 0.4, axis))).toBe("bad_choice");
    expect(core.value()).toEqual(before);
  });

  test("a terminal already shown is refused: it moves with movePane", async () => {
    expect(await kindOf(api(window()).split("t1", "t2"))).toBe("usage");
  });

  test("the person's tab splits only on their words, and their terminal is shown only so", async () => {
    const core = window();

    const refused = await kindOf(api(core).split("t5", "t8"));
    await api(core).split("t5", "t8", { asked: "split my q tab" });
    const theirs = await kindOf(api(core).split("t1", "t9"));

    expect(refused).toBe("protected");
    expect(drawn(rootOf(core, "tb-q"))).toBe("row(t5@0.5, t8@0.5)");
    expect(theirs).toBe("protected");
  });
});

describe("sizes and layout", () => {
  test("resizePane gives the pane its share, and equalize evens it out again", async () => {
    const core = window();
    const workspace = api(core);
    await workspace.split("t1", "t8");

    await workspace.resizePane("t1", 0.25);
    const resized = drawn(rootOf(core, "tb-a"));
    await workspace.equalize("a");

    expect(resized).toBe("row(t1@0.166667, t8@0.5)");
    expect(drawn(rootOf(core, "tb-a"))).toBe("row(t1@1, t8@1)");
  });

  test.each([0, 1, -0.5, 2])("a share of %p is a usage error", async (share) => {
    const core = window();
    await api(core).split("t1", "t8");

    expect(await kindOf(api(core).resizePane("t1", share))).toBe("usage");
  });

  test("a pane alone in its tab has nothing to share", async () => {
    expect(await kindOf(api(window()).resizePane("t1", 0.5))).toBe("usage");
  });

  test("setAxis on the tab turns the row into a column", async () => {
    const core = window();
    await api(core).split("t1", "t8");

    await api(core).setAxis("a", "column");

    expect(drawn(rootOf(core, "tb-a"))).toBe("column(t1@0.5, t8@0.5)");
  });

  test("setAxis on the tab turns the split the person sees, not the one-child line around it", async () => {
    const core = window();
    await api(core).split("t1", "t8", { side: "down" });

    await api(core).setAxis("a", "row");

    expect(drawn(rootOf(core, "tb-a"))).toBe("row(row(t1, t8))");
  });

  test.each(["b", "t2"])(
    "setAxis on %p, a tab of one pane, is refused and writes nothing",
    async (target) => {
      const core = window();
      const before = core.value();

      const refused = await api(core)
        .setAxis(target, "column")
        .then(
          () => undefined,
          (error: unknown) => error,
        );

      expect(refused).toBeInstanceOf(DoritermError);
      expect(refused).toMatchObject({ kind: "usage", hint: expect.stringContaining("split") });
      expect(core.value()).toEqual(before);
    },
  );

  test("setAxis refuses an axis that is not row or column, naming both, and writes nothing", async () => {
    const core = window();
    await api(core).split("t1", "t8");
    const before = core.value();

    const workspace = api(core);
    const call: Promise<unknown> = Reflect.apply(workspace.setAxis, workspace, ["a", "diagonal"]);
    const refused = await call.then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(refused).toBeInstanceOf(DoritermError);
    expect(refused).toMatchObject({ kind: "usage", hint: expect.stringContaining("row, column") });
    expect(core.value()).toEqual(before);
  });
});

describe("moving panes", () => {
  test("a pane moved beside one in another tab leaves its emptied tab, and undo puts both back", async () => {
    const core = window();
    const workspace = api(core);
    const before = core.value();

    await workspace.movePane("t2", "t1", { side: "down" });
    const moved = { tabs: shape(core.value())["~"], a: drawn(rootOf(core, "tb-a")) };
    await workspace.undo();

    expect(moved).toEqual({ tabs: ["a", "c", "q"], a: "row(column(t1, t2))" });
    expect(core.value()).toEqual(before);
  });

  test("swapPanes trades two panes across tabs", async () => {
    const core = window();

    await api(core).swapPanes("t1", "t3");

    expect([drawn(rootOf(core, "tb-a")), drawn(rootOf(core, "tb-c"))]).toEqual([
      "row(t3)",
      "row(t1)",
    ]);
  });

  test("hidePane takes one pane out; the person's own pane never", async () => {
    const core = window();
    const workspace = api(core);
    await workspace.split("t1", "t8");

    await workspace.hidePane("t8");
    const theirs = await kindOf(workspace.hidePane("t5", { asked: "hide q" }));

    expect(drawn(rootOf(core, "tb-a"))).toBe("row(t1@1)");
    expect(theirs).toBe("protected");
  });
});
