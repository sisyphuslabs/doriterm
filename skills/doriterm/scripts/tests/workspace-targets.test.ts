import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { hasCode, isKind } from "../src/errors.ts";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, shape, space, tab } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const NO_CONFIG = join(scratchDir(), "absent.json");

const twoMachines = () =>
  fakeCore({
    spaces: [space("sp-l", "Home", [tab("tb-l1", "local-one", "t1")]), space("sp-ld", "d-dori")],
    remoteSpaces: {
      build: [space("sp-b", "Home", [tab("tb-b1", "build-one", "t1")]), space("sp-bd", "d-dori")],
    },
    terminals: [
      { address: "t1", name: "local-one" },
      { address: "t3", name: "local-docs" },
      { address: "build/t1", name: "build-one" },
      { address: "build/t3", name: "build-docs" },
    ],
    machines: [
      { name: "build", state: "connected" },
      { name: "lab", state: "connected" },
    ],
  });

const kindOf = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => "resolved",
    (error: unknown) => (isKind(error, "usage") ? "usage" : String(error)),
  );

type Workspace = ReturnType<typeof workspaceApi>;

const ON_BUILD: readonly {
  readonly action: string;
  readonly run: (w: Workspace) => Promise<{ readonly machine: string }>;
  readonly build: Readonly<Record<string, readonly string[]>>;
}[] = [
  { action: "hide", run: (w) => w.hide("build/t1"), build: { Home: [], "d-dori": [] } },
  {
    action: "move",
    run: (w) => w.move(["build/t1"], "d-dori"),
    build: { Home: [], "d-dori": ["build-one"] },
  },
  {
    action: "renameTab",
    run: (w) => w.renameTab("build/t1", "renamed"),
    build: { Home: ["renamed"], "d-dori": [] },
  },
  {
    action: "show",
    run: (w) => w.show("build/t3", "d-dori"),
    build: { Home: ["build-one"], "d-dori": ["build-docs"] },
  },
];

describe("an address on another machine", () => {
  test.each(ON_BUILD)(
    "$action acts on that machine's window and leaves this one alone",
    async ({ run, build }) => {
      const core = twoMachines();
      const before = core.value();

      const change = await run(workspaceApi(depsFor(core), NO_CONFIG));

      expect(change.machine).toBe("build");
      expect(shape(core.value("build"))).toEqual(build);
      expect(core.value()).toEqual(before);
    },
  );

  test("a split that finds no such terminal names that machine", async () => {
    const work = workspaceApi(depsFor(twoMachines()), NO_CONFIG).split("build/t1", "build/t99");

    await expect(work).rejects.toMatchObject({
      code: "missing",
      message: expect.stringContaining("on build"),
    });
  });

  test("targets on two machines without a named machine are a usage error and nothing is written", async () => {
    const core = twoMachines();
    const local = core.value();
    const workspace = workspaceApi(depsFor(core), NO_CONFIG);

    expect(await kindOf(workspace.move(["build/t1", "lab/t1"], "d-dori"))).toBe("usage");
    expect(await kindOf(workspace.move(["t1", "build/t1"], "d-dori", { machine: "build" }))).toBe(
      "resolved",
    );

    expect(core.value()).toEqual(local);
    expect(shape(core.value("build"))).toEqual({ Home: [], "d-dori": ["build-one"] });
  });
});

describe("naming one tab twice", () => {
  test("a move that names the same tab by terminal and by id moves it once", async () => {
    const core = twoMachines();

    const change = await workspaceApi(depsFor(core), NO_CONFIG).move(["t1", "tb-l1"], "d-dori");

    expect(change.ops).toHaveLength(1);
    expect(shape(core.value())).toEqual({ Home: [], "d-dori": ["local-one"] });
  });
});

describe("a slash that does not name a machine", () => {
  const named = (extra: Parameters<typeof fakeCore>[0] = {}) =>
    fakeCore({
      spaces: [space("sp-l", "Home", [tab("tb-src", "src/app", "t1")])],
      terminals: [{ address: "t1", name: "worker" }],
      machines: [{ name: "build", state: "connected" }],
      ...extra,
    });

  test.each([{}, { machine: "local" }])(
    "a tab named src/app is found by its name (%p)",
    async (at) => {
      const core = named();

      await workspaceApi(depsFor(core), NO_CONFIG).hide("src/app", at);

      expect(shape(core.value())).toEqual({ Home: [] });
    },
  );

  test("a machine prefix that is also a tab's whole name on that machine is ambiguous", async () => {
    const core = named({
      remoteSpaces: { build: [space("sp-b", "Home", [tab("tb-b", "build/t1", "t2")])] },
      terminals: [
        { address: "t1", name: "worker" },
        { address: "build/t1", name: "one" },
        { address: "build/t2", name: "two" },
      ],
    });
    const before = core.value("build");

    const kind = await workspaceApi(depsFor(core), NO_CONFIG)
      .hide("build/t1")
      .then(
        () => "resolved",
        (error: unknown) => (hasCode(error, "ambiguous") ? "ambiguous" : String(error)),
      );

    expect(kind).toBe("ambiguous");
    expect(core.value("build")).toEqual(before);
  });
});

describe("a local tab named with a machine's prefix", () => {
  const clashing = () =>
    fakeCore({
      spaces: [space("sp-l", "Home", [tab("tb-l", "build/app", "t1")])],
      remoteSpaces: { build: [space("sp-b", "Home", [tab("tb-b", "app", "t2")])] },
      terminals: [
        { address: "t1", name: "local-one" },
        { address: "build/t2", name: "app" },
      ],
      machines: [{ name: "build", state: "connected" }],
    });

  test("without a named machine it is ambiguous, and neither window changes", async () => {
    const core = clashing();
    const [local, build] = [core.value(), core.value("build")];

    const kind = await workspaceApi(depsFor(core), NO_CONFIG)
      .hide("build/app")
      .then(
        () => "resolved",
        (error: unknown) => (hasCode(error, "ambiguous") ? "ambiguous" : String(error)),
      );

    expect(kind).toBe("ambiguous");
    expect(core.value()).toEqual(local);
    expect(core.value("build")).toEqual(build);
  });

  test("with machine local the whole string names the local tab", async () => {
    const core = clashing();
    const build = core.value("build");

    const change = await workspaceApi(depsFor(core), NO_CONFIG).hide("build/app", {
      machine: "local",
    });

    expect(change.machine).toBe("local");
    expect(shape(core.value())).toEqual({ Home: [] });
    expect(core.value("build")).toEqual(build);
  });
});

describe("prefixed and unprefixed targets in one call", () => {
  test("with no machine named they are a usage error, and neither window changes", async () => {
    const core = fakeCore({
      spaces: [space("sp-l", "Home", [tab("tb-l", "notes", "t1")])],
      remoteSpaces: {
        build: [space("sp-b", "Home", [tab("tb-a", "app", "t2"), tab("tb-n", "notes", "t3")])],
      },
      terminals: [
        { address: "t1", name: "notes" },
        { address: "build/t2", name: "app" },
        { address: "build/t3", name: "notes" },
      ],
      machines: [{ name: "build", state: "connected" }],
    });
    const [local, build] = [core.value(), core.value("build")];

    const kind = await kindOf(
      workspaceApi(depsFor(core), NO_CONFIG).move(["build/app", "notes"], "x-dori", {
        create: true,
      }),
    );

    expect(kind).toBe("usage");
    expect(core.value()).toEqual(local);
    expect(core.value("build")).toEqual(build);
  });
});
