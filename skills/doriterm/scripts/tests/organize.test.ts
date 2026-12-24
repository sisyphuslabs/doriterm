import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { DoritermError } from "../src/errors.ts";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, shape, space, tab } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const configured = async (config: unknown): Promise<string> => {
  const path = join(scratchDir(), "organize.json");
  await Bun.write(path, typeof config === "string" ? config : JSON.stringify(config));
  return path;
};

const RULES = {
  rules: [
    { pattern: "doriterm", space: "doriterm-dori" },
    { pattern: "^(build|qa)", space: "ops-dori" },
  ],
  fallback: "labs-dori",
};

const messy = () =>
  fakeCore({
    spaces: [
      space("sp-home", "Home", [
        tab("tb-1", "", "t1"),
        tab("tb-2", "", "t2"),
        tab("tb-3", "", "t3"),
        tab("tb-4", "", "t4"),
      ]),
      space("sp-own", "", [tab("tb-own", "mine", "t9")]),
      space("sp-work", "client-work", [tab("tb-w", "notes", "t5")]),
    ],
    terminals: [
      { address: "t1", name: "doriterm-relay" },
      { address: "t2", name: "build" },
      { address: "t3", name: "misc" },
      { address: "t4", name: "tagged", labels: { workspace: "billing-dori" } },
      { address: "t5", name: "doriterm-notes" },
      { address: "t9", name: "opened-77aa" },
    ],
  });

describe("organize", () => {
  test("lanes go to the space their name rule, their label or the fallback names, and tabs take the terminal's name", async () => {
    const core = messy();

    await workspaceApi(depsFor(core), await configured(RULES)).organize();

    expect(shape(core.value())).toEqual({
      Home: [],
      "": ["mine"],
      "client-work": ["notes"],
      "doriterm-dori": ["doriterm-relay"],
      "ops-dori": ["build"],
      "labs-dori": ["misc"],
      "billing-dori": ["tagged"],
    });
  });

  test("a lane keeps the space it was started for when its tab is renamed first", async () => {
    const core = fakeCore({
      spaces: [space("sp-home", "Home", [tab("tb-1", "old", "t1"), tab("tb-2", "old", "t2")])],
      terminals: [
        { address: "t1", name: "api", labels: { workspace: "shop-dori", space: "shop-dori" } },
        { address: "t2", name: "web", labels: { workspace: "shop-dori" } },
      ],
    });
    const workspace = workspaceApi(depsFor(core), await configured({}));
    await workspace.syncNames();
    expect(core.labelsOf("t1")).toMatchObject({ space: "Home", workspace: "Home" });
    await workspace.move(["t2"], "web-dori", { create: true });

    await workspace.organize();

    expect(shape(core.value())).toEqual({ Home: [], "web-dori": ["web"], "shop-dori": ["api"] });
  });

  test("without a rule, a label or a fallback a lane stays where it is and is reported", async () => {
    const core = messy();
    const workspace = workspaceApi(depsFor(core), await configured({ rules: RULES.rules }));

    const change = await workspace.organize();

    expect(shape(core.value())["Home"]).toEqual(["misc"]);
    expect(change.notes.filter((note) => note.startsWith("left "))).toHaveLength(1);
  });

  test("prune removes the named space organize emptied and keeps the unnamed one even when empty", async () => {
    const core = fakeCore({
      spaces: [
        space("sp-home", "Home", [tab("tb-1", "", "t1")]),
        space("sp-own", "", [tab("tb-2", "", "t2")]),
      ],
      terminals: [
        { address: "t1", name: "build" },
        { address: "t2", name: "qa-notes" },
      ],
    });

    await workspaceApi(depsFor(core), await configured(RULES)).organize({ prune: true });

    expect(shape(core.value())).toEqual({ "": [], "ops-dori": ["build", "qa-notes"] });
  });

  test("a dry run reports the plan and writes nothing", async () => {
    const core = messy();
    const before = core.value();

    const change = await workspaceApi(depsFor(core), await configured(RULES)).organize({
      dryRun: true,
    });

    expect(change.written).toBe(false);
    expect(change.notes.filter((note) => note.startsWith("move "))).toHaveLength(4);
    expect(core.value()).toEqual(before);
  });
});

describe("a broken organize.json", () => {
  test.each([
    ["invalid JSON", '{"rules":[{"pattern":"build","space":"ops-dori"}],'],
    ["a rule without space", { rules: [{ pattern: "build", spaces: "ops-dori" }] }],
    ["a rule without pattern", { rules: [{ space: "ops-dori" }] }],
    ["a rule that is not an object", { rules: ["build"] }],
    ["rules that is not a list", { rules: { pattern: "build", space: "ops-dori" } }],
    ["a fallback that is not a string", { fallback: ["labs-dori"] }],
    ["a misspelled key", { rule: [{ pattern: "build", space: "ops-dori" }] }],
    ["a list at the top", [RULES]],
    ["a pattern that is not a regex", { rules: [{ pattern: "(build", space: "ops-dori" }] }],
    ["a rule naming a space the person named", { rules: [{ pattern: "misc", space: "Personal" }] }],
    ["a rule naming the unnamed space", { rules: [{ pattern: "misc", space: "" }] }],
    ["a rule naming the bare suffix", { rules: [{ pattern: "misc", space: "-dori" }] }],
    ["a fallback that is not a -dori space", { fallback: "Home" }],
  ])("%s is a config error that names the file, and nothing moves", async (_, config) => {
    const core = messy();
    const before = core.value();
    const path = await configured(config);

    const failure = await workspaceApi(depsFor(core), path)
      .organize()
      .then(
        () => undefined,
        (error: unknown) => error,
      );

    expect(failure).toBeInstanceOf(DoritermError);
    expect(failure).toMatchObject({
      kind: "usage",
      code: "config",
      message: expect.stringContaining(path),
    });
    expect(core.value()).toEqual(before);
  });
});

describe("prune", () => {
  test("a -dori space that was empty before organize ran is kept", async () => {
    const core = fakeCore({
      spaces: [space("sp-home", "Home", [tab("tb-1", "", "t1")]), space("sp-next", "next-dori")],
      terminals: [{ address: "t1", name: "build" }],
    });

    const change = await workspaceApi(depsFor(core), await configured(RULES)).organize({
      prune: true,
    });

    expect(shape(core.value())).toEqual({ "next-dori": [], "ops-dori": ["build"] });
    expect(change.notes).not.toContain("remove empty space 'next-dori'");
  });
});

describe("the bare -dori name", () => {
  const bare = () =>
    fakeCore({
      spaces: [
        space("sp-home", "Home", [tab("tb-1", "", "t1")]),
        space("sp-bare", "-dori", [tab("tb-2", "mine", "t2")]),
      ],
      terminals: [
        { address: "t1", name: "w", labels: { workspace: "-dori" } },
        { address: "t2", name: "renamed" },
      ],
    });

  test("a lane labelled -dori stays where it is, with a note, even with a fallback", async () => {
    const core = bare();

    const change = await workspaceApi(
      depsFor(core),
      await configured({ fallback: "labs-dori" }),
    ).organize({ dryRun: true });

    expect(change.notes).toContain(
      "left 'w' (t1): its label names '-dori', which is not a space organize uses",
    );
    expect(change.notes.filter((note) => note.startsWith("move "))).toEqual([]);
  });

  test("a space named -dori is not organize's: its tabs are not renamed and it is not pruned", async () => {
    const core = bare();

    await workspaceApi(depsFor(core), await configured(RULES)).organize({ prune: true });

    expect(shape(core.value())["-dori"]).toEqual(["mine"]);
  });
});
