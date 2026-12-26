import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { hasCode, isKind } from "../src/errors.ts";
import { list, rawOf, type Raw } from "../src/json.ts";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, renameTabIn, shape, space, tab } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const NO_CONFIG = join(scratchDir(), "absent.json");

const rejectionKind = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
    return "resolved";
  } catch (error) {
    if (isKind(error, "protected") || hasCode(error, "ambiguous") || hasCode(error, "missing")) {
      return error.code;
    }
    throw error;
  }
};

const lanes = () =>
  fakeCore({
    spaces: [
      space("sp-home", "Home", [tab("tb-api", "", "t1"), tab("tb-web", "web", "t2")]),
      space("sp-dori", "api-dori"),
      space("sp-own", "", [tab("tb-own", "mine", "t9")]),
    ],
    terminals: [
      { address: "t1", name: "api-fix" },
      { address: "t2", name: "web" },
      { address: "t9", name: "opened-0a1b2c" },
    ],
  });

describe("moving tabs", () => {
  test("a moved tab lands in the destination space and the rest stay put", async () => {
    const core = lanes();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);

    await workspace.move(["t1"], "api-dori");

    expect(shape(core.value())).toEqual({ Home: ["web"], "api-dori": [""], "": ["mine"] });
  });

  test("a write that loses the version race replans on top of the other writer's document", async () => {
    const core = lanes();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);
    core.raceOnce((value) => ({
      ...value,
      spaces: [
        ...list(value, "spaces"),
        space("sp-other", "other-seat", [tab("tb-x", "theirs", "t2")]),
      ],
    }));

    await workspace.move(["t1"], "api-dori");

    expect(shape(core.value())).toEqual({
      Home: ["web"],
      "api-dori": [""],
      "": ["mine"],
      "other-seat": ["theirs"],
    });
  });

  test("a missing destination is refused unless create is asked for", async () => {
    const core = lanes();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);

    expect(await rejectionKind(workspace.move(["t1"], "new-dori"))).toBe("missing");
    await workspace.move(["t1"], "new-dori", { create: true });

    expect(shape(core.value())["new-dori"]).toEqual([""]);
  });

  test("the labels of a moved lane name the space and tab it now sits in", async () => {
    const core = lanes();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);

    await workspace.move(["t2"], "api-dori");

    expect(core.labelsOf("t2")).toEqual({
      space: "api-dori",
      workspace: "api-dori",
      where: "api-dori / web",
    });
  });
});

type Workspace = ReturnType<typeof workspaceApi>;

const ATTEMPTS: readonly {
  readonly action: string;
  readonly run: (w: Workspace) => Promise<unknown>;
}[] = [
  { action: "move", run: (w) => w.move(["t9"], "api-dori") },
  { action: "rename", run: (w) => w.renameTab("t9", "taken") },
  { action: "hide", run: (w) => w.hide("tb-own") },
];

describe("the person's own tabs", () => {
  test.each(ATTEMPTS)("$action is refused and the document is left as it was", async ({ run }) => {
    const core = lanes();
    const before = core.value();

    expect(await rejectionKind(run(workspaceApi(depsFor(core), NO_CONFIG)))).toBe("protected");

    expect(core.value()).toEqual(before);
  });

  test("an agent's terminal moves whatever its labels claim: only who opened it protects it", async () => {
    const core = fakeCore({
      spaces: [
        space("sp-home", "Home", [tab("tb-n", "notes", "t4")]),
        space("sp-dori", "api-dori"),
      ],
      terminals: [{ address: "t4", name: "plain", labels: { owner: "person" } }],
    });

    const kind = await rejectionKind(
      workspaceApi(depsFor(core), NO_CONFIG).move(["t4"], "api-dori"),
    );

    expect(kind).toBe("resolved");
    expect(shape(core.value())).toEqual({ Home: [], "api-dori": ["notes"] });
  });

  test("the person's terminal stays protected after it finished, and an unknown one is refused too", async () => {
    const core = fakeCore({
      spaces: [
        space("sp-home", "Home", [tab("tb-done", "done", "t5"), tab("tb-gone", "gone", "t6")]),
        space("sp-dori", "api-dori"),
      ],
      terminals: [{ address: "t5", name: "opened-ffee00", state: "finished" }],
    });
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);

    expect(await rejectionKind(workspace.hide("tb-done"))).toBe("protected");
    expect(await rejectionKind(workspace.hide("tb-gone"))).toBe("protected");
    expect(shape(core.value())).toEqual({ Home: ["done", "gone"], "api-dori": [] });
  });
});

describe("finished lanes", () => {
  test("the tab of a lane that finished can still be hidden", async () => {
    const core = fakeCore({
      spaces: [space("sp-home", "Home", [tab("tb-old", "old", "t7")])],
      terminals: [{ address: "t7", name: "api-old", state: "finished" }],
    });

    await workspaceApi(depsFor(core), NO_CONFIG).hide("tb-old");

    expect(shape(core.value())).toEqual({ Home: [] });
  });
});

/** A tab after the person opened a PDF beside what it showed. */
const withPdf = (one: Raw): Raw => {
  const root = rawOf(one["root"]);
  const pdf = { id: "p-pdf", type: "block", content: { mod: "doriterm.pdf" } };
  return { ...one, root: { ...root, children: [...list(root, "children"), pdf] } };
};

describe("undo and redo", () => {
  test("undo puts the document back exactly, tab order included; redo applies the change again", async () => {
    const core = lanes();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);
    const before = core.value();
    await workspace.move(["t1", "t2"], "fresh-dori", { create: true });
    const moved = core.value();

    await workspace.undo();
    const undone = core.value();
    await workspace.redo();

    expect(undone).toEqual(before);
    expect(core.value()).toEqual(moved);
  });

  test("undo skips the step whose tab was renamed since and still reverts the others", async () => {
    const core = fakeCore({
      spaces: [space("sp-home", "Home", [tab("tb-api", "", "t1"), tab("tb-web", "old", "t2")])],
      terminals: [
        { address: "t1", name: "api-fix" },
        { address: "t2", name: "web" },
      ],
    });
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);
    await workspace.syncNames();
    core.edit((value) => renameTabIn(value, "tb-api", "hand-named"));

    const change = await workspace.undo();

    expect(change.skipped).toHaveLength(1);
    expect(shape(core.value())).toEqual({ Home: ["hand-named", "old"] });
  });

  test("undo skips a step whose terminal became the person's since", async () => {
    const core = lanes();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);
    await workspace.move(["t1"], "api-dori");
    const moved = core.value();
    core.claim("t1");

    const change = await workspace.undo();

    expect(change).toMatchObject({
      ops: [],
      written: false,
      notes: [expect.stringContaining("t1"), expect.stringContaining("passed over")],
    });
    expect(core.value()).toEqual(moved);
  });

  test("undo of a show leaves the tab when a person added a pane to it since", async () => {
    const core = lanes();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);
    await workspace.hide("t1");
    await workspace.show("t1", "docs-dori");
    core.edit((value) => ({
      ...value,
      spaces: list(value, "spaces").map((each) => {
        const one = rawOf(each);
        return one["name"] === "docs-dori"
          ? { ...one, tabs: list(one, "tabs").map((entry) => withPdf(rawOf(entry))) }
          : one;
      }),
    }));
    const edited = core.value();

    const change = await workspace.undo();

    expect(core.value()).toEqual(edited);
    expect(change).toMatchObject({
      written: false,
      skipped: [expect.stringContaining("changed since"), expect.stringContaining("holds tabs")],
    });
  });

  test("a dry run of undo reports the steps and leaves the change undoable", async () => {
    const core = lanes();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);
    await workspace.move(["t1"], "api-dori");
    const moved = core.value();

    const planned = await workspace.undo({ dryRun: true });
    await workspace.undo();

    expect(planned).toMatchObject({ written: false, ops: [{ kind: "tab.move", to: "sp-home" }] });
    expect(moved).not.toEqual(core.value());
    expect(shape(core.value())["Home"]).toEqual(["", "web"]);
  });

  test("a new change clears what could be redone", async () => {
    const core = lanes();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);
    await workspace.move(["t1"], "api-dori");
    await workspace.undo();

    await workspace.renameTab("t2", "web-2");

    expect((await workspace.history()).undone).toEqual([]);
  });
});

describe("showing a terminal", () => {
  test("a terminal is shown once, in a space made for it when absent", async () => {
    const core = fakeCore({ terminals: [{ address: "t3", name: "docs" }] });
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);

    await workspace.show("t3", "docs-dori");
    const again = await workspace.show("t3", "docs-dori");

    expect(shape(core.value())).toEqual({ "docs-dori": ["docs"] });
    expect(again.written).toBe(false);
  });

  test("two spaces sharing the name are a decision for the person, and nothing is written", async () => {
    const core = fakeCore({
      spaces: [space("sp-a", "twin-dori"), space("sp-b", "twin-dori")],
      terminals: [{ address: "t3", name: "docs" }],
    });
    const before = core.value();

    const kind = await rejectionKind(
      workspaceApi(depsFor(core), NO_CONFIG).show("t3", "twin-dori"),
    );

    expect(kind).toBe("ambiguous");
    expect(core.value()).toEqual(before);
  });
});
