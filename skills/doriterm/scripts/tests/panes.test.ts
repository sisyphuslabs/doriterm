import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { Deps } from "../src/commit.ts";
import { fileJournal } from "../src/journal.ts";
import { isRaw, list, rawOf, type Raw } from "../src/json.ts";
import { contentOf, specOf, type PaneKind, type PaneTarget } from "../src/pane-kinds.ts";
import { panelsApi } from "../src/panels.ts";
import { panesApi } from "../src/panes-api.ts";
import { workspaceApi } from "../src/workspace.ts";
import { docsCore } from "./support/docs-core.ts";
import { depsFor, fakeCore, shape } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const LAYOUT = {
  spaces: [
    {
      id: "sp-home",
      name: "Home",
      folder: "",
      tabs: [
        {
          id: "tb-web",
          name: "web",
          root: {
            id: "tb-web",
            type: "row",
            children: [{ id: "p-web", type: "block", content: { terminal: "t2" } }],
          },
        },
      ],
    },
  ],
};

test("a terminal that has ended is refused and nothing is written", async () => {
  const core = fakeCore({
    spaces: LAYOUT.spaces,
    terminals: [{ address: "t1", name: "done", state: "finished" }],
  });
  const panes = panesApi(depsFor(core), panelsApi(core.rpc, "t9").focus);

  await expect(panes.open({ kind: "terminal", terminal: "t1" })).rejects.toMatchObject({
    kind: "wrong_state",
    code: "finished",
  });

  expect(shape(core.value())).toEqual({ Home: ["web"] });
});

type Case = {
  readonly kind: PaneKind;
  readonly target: PaneTarget;
  readonly shows: string | null;
  readonly content: Raw;
};

const CASES: readonly Case[] = [
  {
    kind: "terminal",
    target: { kind: "terminal", terminal: "t5" },
    shows: "t5",
    content: { terminal: "t5" },
  },
  {
    kind: "file",
    target: { kind: "file", path: "/srv/notes.md" },
    shows: "/srv/notes.md",
    content: { mod: "doriterm.file", props: { path: "/srv/notes.md" } },
  },
  {
    kind: "image",
    target: { kind: "image", path: "~/hero.png", from: "box" },
    shows: "~/hero.png",
    content: { mod: "doriterm.image", props: { path: "~/hero.png", on: "box" } },
  },
  {
    kind: "pdf",
    target: { kind: "pdf", path: "/srv/spec.pdf" },
    shows: "/srv/spec.pdf",
    content: { mod: "doriterm.pdf", props: { path: "/srv/spec.pdf" } },
  },
  {
    kind: "diff",
    target: { kind: "diff", folder: "/repo", path: "src/a.ts", mode: "split" },
    shows: "src/a.ts",
    content: {
      mod: "doriterm.changes",
      props: { folder: "/repo", path: "src/a.ts", mode: "split" },
    },
  },
  {
    kind: "browser",
    target: { kind: "browser", url: "http://localhost:5173/" },
    shows: "http://localhost:5173/",
    content: { mod: "doriterm.browser", props: { url: "http://localhost:5173/" } },
  },
  {
    kind: "files",
    target: { kind: "files", folder: "/repo" },
    shows: "/repo",
    content: { mod: "doriterm.files", props: { folder: "/repo" } },
  },
  {
    kind: "files",
    target: { kind: "files", folder: "~/notes", from: "box" },
    shows: "~/notes",
    content: { mod: "doriterm.files", props: { folder: "~/notes", on: "box" } },
  },
  {
    kind: "devices",
    target: { kind: "devices" },
    shows: null,
    content: { mod: "doriterm.devices" },
  },
  {
    kind: "sessions",
    target: { kind: "sessions" },
    shows: null,
    content: { mod: "doriterm.sessions" },
  },
];

const setup = () => {
  const core = docsCore(LAYOUT, ["t2", "t5"]);
  const deps: Deps = { rpc: core.rpc, journal: fileJournal(join(scratchDir(), "journal.json")) };
  const panes = panesApi(deps, panelsApi(core.rpc, "t7", () => 1).focus);
  const layout = async (): Promise<Raw> =>
    rawOf(rawOf(await core.rpc("doc.get", { name: "herdr-app" }))["value"]);
  return {
    core,
    panes,
    layout,
    undo: () => workspaceApi(deps, join(scratchDir(), "none.json")).undo(),
  };
};

const blocksIn = (node: unknown): readonly Raw[] =>
  !isRaw(node) ? [] : node["type"] === "block" ? [node] : list(node, "children").flatMap(blocksIn);

const tabs = (value: Raw): readonly Raw[] =>
  list(value, "spaces").flatMap((space) => list(rawOf(space), "tabs").map(rawOf));

const contentsOf = (value: Raw, tab: string): readonly unknown[] =>
  tabs(value)
    .filter((each) => each["id"] === tab)
    .flatMap((each) => blocksIn(each["root"]).map((block) => block["content"]));

const ADDRESS = /^local\/(tb[\w-]+)\/(p[\w-]+)$/;

describe.each(CASES)("dt.panes with a $kind pane", ({ kind, target, shows, content }) => {
  test("open plans on a dry run, then gives it a tab; list names it; a second open keeps it", async () => {
    const { panes, layout } = setup();
    const planned = await panes.open({ ...target, dryRun: true });
    expect(planned).toMatchObject({ written: false });
    expect(planned.ops.map((op) => op.kind)).toEqual(["tab.add"]);
    expect(tabs(await layout())).toHaveLength(1);

    const opened = await panes.open(target);
    expect(opened.written).toBe(true);
    const [, tab = ""] = ADDRESS.exec(opened.pane) ?? [];
    expect(contentsOf(await layout(), tab)).toEqual([content]);
    expect((await panes.list()).find((row) => row.pane === opened.pane)).toMatchObject({
      kind,
      target: shows,
      space: "Home",
    });

    const again = await panes.open(target);
    expect(again).toMatchObject({ written: false, pane: opened.pane });
    expect(again.notes).toHaveLength(1);
  });

  test("focus asks every device to show it; close takes it out and undo brings it back", async () => {
    const { core, panes, layout, undo } = setup();
    const opened = await panes.open(target);
    expect(await panes.focus(opened.pane)).toMatchObject({ pane: opened.pane });
    expect(rawOf(core.ui()["focus"])["pane"]).toBe(opened.pane);

    expect(await panes.close(opened.pane)).toMatchObject({ written: true });
    expect((await panes.list()).map((row) => row.kind)).toEqual(["terminal"]);
    await undo();
    expect((await panes.list()).map((row) => row.pane)).toContain(opened.pane);
    expect(tabs(await layout())).toHaveLength(2);
  });

  test("split shows it beside a terminal in that terminal's tab, and close leaves the terminal", async () => {
    const { panes, layout } = setup();
    const { kind: _kind, ...rest } = target;
    const split = await panes.split("local/tb-web/p-web", { kind, ...rest, side: "down" });
    expect(split.pane.startsWith("local/tb-web/")).toBe(true);
    expect(contentsOf(await layout(), "tb-web")).toEqual([{ terminal: "t2" }, content]);
    await panes.close(split.pane);
    expect(contentsOf(await layout(), "tb-web")).toEqual([{ terminal: "t2" }]);
  });
});

test("kind viewer picks the file's viewer by its extension, and a bad target is refused", async () => {
  const { panes } = setup();
  const opened = await panes.open({ kind: "viewer", path: "/srv/report.PDF" });
  expect((await panes.list()).find((row) => row.pane === opened.pane)?.kind).toBe("pdf");
  await expect(panes.open({ kind: "file", path: "notes.md" })).rejects.toMatchObject({
    code: "usage",
  });
  await expect(panes.open({ kind: "browser", url: "file:///etc/passwd" })).rejects.toMatchObject({
    code: "usage",
  });
  await expect(panes.open({ kind: "terminal", terminal: "t404" })).rejects.toMatchObject({
    kind: "not_found",
  });
});

// A machine name is relative to the core that resolves it, so a file on the window's own machine
// is written with no `on`: every client reads it on the window's machine (doriterm#3393).
test("a file on the window's own machine is written with no on; a file elsewhere names its machine", () => {
  for (const kind of ["file", "image", "pdf"] as const) {
    const path = "/srv/a";
    expect(contentOf(specOf({ kind, path }, "box"))["props"]).toEqual({ path });
    expect(contentOf(specOf({ kind, path, from: "box" }, "box"))["props"]).toEqual({ path });
    expect(contentOf(specOf({ kind, path, from: "lab" }, "box"))["props"]).toEqual({
      path,
      on: "lab",
    });
  }
});

test("a second diff shows in the window's one diff pane instead of a new one", async () => {
  const { panes } = setup();
  const first = await panes.open({ kind: "diff", folder: "/repo", path: "a.ts" });
  const second = await panes.open({ kind: "diff", folder: "/repo", path: "b.ts" });
  expect(second).toMatchObject({ written: true, pane: first.pane });
  expect((await panes.list()).filter((row) => row.kind === "diff")).toMatchObject([
    { target: "b.ts" },
  ]);
});

test("a pane named by its address opens the new one in that machine's window", async () => {
  const core = fakeCore({
    remoteSpaces: { box: LAYOUT.spaces },
    terminals: [{ address: "box/t2", name: "web" }],
    machines: [{ name: "box", state: "connected" }],
  });
  const panes = panesApi(depsFor(core), panelsApi(core.rpc, "t9").focus);

  const opened = await panes.open({ kind: "devices", beside: "box/tb-web/p-web" });

  expect(opened).toMatchObject({ machine: "box", written: true });
  await expect(
    panes.open({ kind: "devices", beside: "box/tb-web/p-web", on: "local" }),
  ).rejects.toMatchObject({ kind: "usage" });
});

test("a new pane goes to no space when two have the name given", async () => {
  const twins = LAYOUT.spaces.map((each) => ({ ...each, name: "Work" }));
  const core = fakeCore({ spaces: [...twins, ...twins.map((each) => ({ ...each, id: "sp-2" }))] });
  const panes = panesApi(depsFor(core), panelsApi(core.rpc, "t9").focus);

  await expect(
    panes.open({ kind: "files", folder: "/srv", space: "Work", dryRun: true }),
  ).rejects.toMatchObject({ code: "ambiguous" });
});
