import { expect, test } from "bun:test";
import { snapshot } from "../src/commit.ts";
import type { Raw } from "../src/json.ts";
import { contentOf, specOf, type PaneTarget } from "../src/pane-kinds.ts";
import { replayable } from "../src/replay.ts";
import { connect } from "../sdk.ts";
import { fakeCore } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const pane = (id: string, content: Raw): Raw => ({ id, type: "block", content });

/** The person's own terminal in one tab with a diff, a text file and a web page. */
const theirs = () => {
  const children = [
    pane("p-own", { terminal: "t5" }),
    pane("p-diff", contentOf(specOf({ kind: "diff", folder: "/repo", path: "a.ts" }, "local"))),
    pane("p-view", contentOf(specOf({ kind: "file", path: "/repo/a.md" }, "local"))),
    pane("p-page", contentOf(specOf({ kind: "browser", url: "http://localhost:5173/" }, "local"))),
  ];
  const tab = { id: "tb-own", name: "own", root: { id: "s-own", type: "row", children } };
  const core = fakeCore({
    spaces: [{ id: "sp", name: "Home", folder: "/repo", tabs: [tab] }],
    terminals: [
      { address: "t5", name: "opened-aa" },
      { address: "t8", name: "lane" },
      { address: "t9", name: "agent" },
    ],
  });
  return { core, dt: connect({ rpc: core.rpc, home: scratchDir(), caller: "t9" }) };
};
type Dt = ReturnType<typeof theirs>["dt"];
type Given = { readonly asked?: string };

const NEED_WORDS: readonly (readonly [string, (dt: Dt, given: Given) => Promise<unknown>])[] = [
  ["git.show", (dt, given) => dt.git.show("b.ts", { beside: "t5", ...given })],
  ["panes.split", (dt, given) => dt.panes.split("t5", { terminal: "t8", ...given })],
  ["viewer.open", (dt, given) => dt.viewer.open("/repo/b.md", { beside: "t5", ...given })],
  ["panes.close", (dt, given) => dt.panes.close("local/tb-own/p-diff", given)],
  ["viewer.close", (dt, given) => dt.viewer.close("local/tb-own/p-view", given)],
];

test.each(NEED_WORDS)("%s on the person's words is undone and done again", async (_name, call) => {
  const { core, dt } = theirs();
  const before = core.value()["spaces"];

  await call(dt, { asked: "do it there" });
  const after = core.value()["spaces"];
  const undone = await dt.workspace.undo();

  expect(undone).toMatchObject({ written: true, notes: [] });
  expect(core.value()["spaces"]).toEqual(before);
  expect(await dt.workspace.redo()).toMatchObject({ written: true });
  expect(core.value()["spaces"]).toEqual(after);
});

test.each(NEED_WORDS)("%s takes empty words for no words", async (_name, call) => {
  const { core, dt } = theirs();
  const before = core.value()["spaces"];

  await expect(call(dt, { asked: " " })).rejects.toMatchObject({ code: "usage" });

  expect(core.value()["spaces"]).toEqual(before);
});

test.each([
  ["viewer.wrap", (dt: Dt) => dt.viewer.wrap("local/tb-own/p-view", true)],
  ["viewer.gotoLine", (dt: Dt) => dt.viewer.gotoLine("local/tb-own/p-view", 3)],
] as const)("%s needs no words in the person's tab, and its undo needs none", async (_n, call) => {
  const { core, dt } = theirs();
  const before = core.value()["spaces"];

  await call(dt);

  expect(await dt.workspace.undo()).toMatchObject({ written: true, notes: [] });
  expect(core.value()["spaces"]).toEqual(before);
});

test("a diff of an agent's tab stays when the person has their own terminal there by now", async () => {
  const { core, dt } = theirs();
  const agents = await dt.panes.open({ kind: "terminal", terminal: "t8" });
  await dt.panes.close("local/tb-own/p-diff", { asked: "close it" });
  await dt.git.show("a.ts", { beside: agents.pane, folder: "/repo" });
  await dt.git.show("b.ts", { folder: "/repo" });
  core.claim("t8");
  const before = core.value()["spaces"];

  const undone = await dt.workspace.undo();

  expect(undone).toMatchObject({ written: false });
  expect(core.value()["spaces"]).toEqual(before);
});

test("a split from the palette with empty words starts no shell", async () => {
  const { core, dt } = theirs();

  const refused = dt.palette.run("pane.split:right", { pane: "local/tb-own/p-own", asked: " " });

  await expect(refused).rejects.toMatchObject({ code: "usage", message: "asked is empty" });
  expect(core.calls().filter((call) => call.method === "terminal.run")).toEqual([]);
});

test.each([
  ["file", { kind: "file", path: "/repo/a.md" }, { kind: "file", path: "/repo/b.md" }],
  ["page", { kind: "browser", url: "http://a.test/" }, { kind: "browser", url: "http://b.test/" }],
] as const)(
  "a step that changes which %s a pane shows is no view change",
  async (_name, was, is) => {
    const root = (shown: PaneTarget): Raw => ({
      id: "s",
      type: "row",
      children: [pane("p-own", { terminal: "t5" }), pane("p", contentOf(specOf(shown, "local")))],
    });
    const tab = { id: "tb", name: "own", root: root(was) };
    const core = fakeCore({
      spaces: [{ id: "sp", name: "Home", folder: "/repo", tabs: [tab] }],
      terminals: [{ address: "t5", name: "opened-aa" }],
    });
    const { snap } = await snapshot(core.rpc, "local");

    const plan = replayable(snap, [{ kind: "tab.root", tab: "tb", from: root(was), to: root(is) }]);

    expect(plan.ops).toEqual([]);
  },
);
