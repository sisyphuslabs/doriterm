import { expect, test } from "bun:test";
import type { Raw } from "../src/json.ts";
import { contentOf, specOf } from "../src/pane-kinds.ts";
import { panelsApi } from "../src/panels.ts";
import { panesApi } from "../src/panes-api.ts";
import { depsFor, fakeCore } from "./support/fake-core.ts";

const pane = (id: string, content: Raw): Raw => ({ id, type: "block", content });

/** A window whose person reads `a.ts` beside their own terminal; an agent's terminal has a tab too. */
const besideTheirs = () => {
  const theirs = {
    id: "tb-own",
    name: "own",
    root: {
      id: "s-own",
      type: "row",
      children: [
        pane("p-own", { terminal: "t5" }),
        pane("p-diff", contentOf(specOf({ kind: "diff", folder: "/repo", path: "a.ts" }, "local"))),
      ],
    },
  };
  const agent = {
    id: "tb-agent",
    name: "agent",
    root: { id: "s-agent", type: "row", children: [pane("p-agent", { terminal: "t6" })] },
  };
  const core = fakeCore({
    spaces: [{ id: "sp", name: "Home", folder: "", tabs: [theirs, agent] }],
    terminals: [
      { address: "t5", name: "opened-aa" },
      { address: "t6", name: "lane" },
    ],
  });
  const panes = panesApi(depsFor(core), panelsApi(core.rpc, "t9").focus);
  const shown = async () => (await panes.list()).filter((row) => row.kind === "diff");
  const open = (path: string, given: { readonly asked?: string; readonly beside?: string } = {}) =>
    panes.open({ kind: "diff", folder: "/repo", path, ...given });
  return { shown, open };
};

test("a diff the person reads beside their own terminal stays; another file gets a pane elsewhere", async () => {
  const { shown, open } = besideTheirs();

  const first = await open("b.ts");
  const second = await open("c.ts");

  expect(second.pane).toBe(first.pane);
  expect((await shown()).map((row) => row.target)).toEqual(["a.ts", "c.ts"]);
  await open("d.ts", { asked: "show me d.ts there" });
  expect((await shown()).map((row) => row.target)).toEqual(["d.ts", "c.ts"]);
});

test("a pane the caller names decides where the diff goes, and theirs is still kept", async () => {
  const { shown, open } = besideTheirs();

  const opened = await open("b.ts", { beside: "local/tb-agent/p-agent" });

  expect(opened.pane).toStartWith("local/tb-agent/");
  await expect(open("c.ts", { beside: "local/tb-own/p-diff" })).resolves.toMatchObject({
    pane: opened.pane,
  });
  expect((await shown()).map((row) => row.target)).toEqual(["a.ts", "c.ts"]);
});

test("naming the person's own pane without asked is refused, and it keeps its file", async () => {
  const { shown, open } = besideTheirs();

  const refused = open("b.ts", { beside: "local/tb-own/p-diff" });

  await expect(refused).rejects.toMatchObject({ code: "protected" });
  expect((await shown()).map((row) => row.target)).toEqual(["a.ts"]);
});

test.each(["via", "core"])(
  "a page whose pane names another machine in %s is not the page here",
  async (key) => {
    const url = "http://localhost:5173/";
    const through = { mod: "doriterm.browser", props: { url, [key]: "build-box" } };
    const root = { id: "s", type: "row", children: [{ id: "p", type: "block", content: through }] };
    const tab = { id: "tb", name: "page", root };
    const core = fakeCore({ spaces: [{ id: "sp", name: "Home", folder: "", tabs: [tab] }] });
    const panes = panesApi(depsFor(core), panelsApi(core.rpc, "t9").focus);

    const opened = await panes.open({ kind: "browser", url });

    expect(opened).toMatchObject({ written: true });
    expect(await panes.list()).toHaveLength(2);
  },
);
