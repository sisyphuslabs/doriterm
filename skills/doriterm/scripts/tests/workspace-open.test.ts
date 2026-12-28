import { expect, test } from "bun:test";
import { join } from "node:path";
import { coreError, DoritermError } from "../src/errors.ts";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, shape, space, tab } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const repo = () =>
  fakeCore({
    spaces: [
      space("sp-site", "site", [tab("tb-site", "shell", "t1")]),
      space("sp-feat", "feat", [tab("tb-feat", "shell", "t2")]),
    ],
    terminals: [
      { address: "t1", cwd: "/w/site" },
      { address: "t2", cwd: "/w/site-feat/src" },
    ],
  });

const api = (core: ReturnType<typeof fakeCore>) =>
  workspaceApi(depsFor(core), join(scratchDir(), "absent.json"));

const runs = (core: ReturnType<typeof fakeCore>) =>
  core.calls().filter((call) => call.method === "terminal.run");

test("a folder a space already shows is not opened again: the closest space is named and nothing starts", async () => {
  const core = repo();
  const opened = await api(core).open("/w/site-feat/");
  expect(opened.written).toBe(false);
  expect(opened.notes).toEqual(["/w/site-feat is already open in feat"]);
  expect((await api(core).open("/w/site")).notes).toEqual(["/w/site is already open in site"]);
  expect(runs(core)).toHaveLength(0);
});

test("a new folder starts one shell there and adds its space and tab as one change that undo takes back", async () => {
  const core = repo();
  const workspace = api(core);
  const opened = await workspace.open("/w/site-fix", { name: "fix" });
  expect(opened.written).toBe(true);
  expect(runs(core).map((call) => call.params["cwd"])).toEqual(["/w/site-fix"]);
  expect(shape(core.value())).toEqual({ site: ["shell"], feat: ["shell"], fix: ["site-fix"] });
  const spaces = core.value()["spaces"];
  expect(Array.isArray(spaces) && spaces.at(-1)).toMatchObject({ folder: "/w/site-fix" });
  expect((await workspace.open("/w/site-fix")).written).toBe(false);
  await workspace.undo();
  expect(shape(core.value())).toEqual({ site: ["shell"], feat: ["shell"] });
});

test("two calls that open one folder at once leave one space and one shell", async () => {
  const core = fakeCore({ spaces: [] });
  const workspace = api(core);
  const both = await Promise.all([workspace.open("/w/new"), workspace.open("/w/new")]);
  expect(runs(core)).toHaveLength(2);
  expect(both.filter((each) => each.written)).toHaveLength(1);
  expect(shape(core.value())).toEqual({ "": ["new"] });
  expect(core.addresses()).toHaveLength(1);
});

test("a shell whose tab was written though the reply was lost is kept", async () => {
  const core = fakeCore({ spaces: [] });
  const deps = depsFor(core);
  const lossy = workspaceApi(
    {
      ...deps,
      rpc: async (method, params) => {
        const reply = await core.rpc(method, params);
        if (method === "doc.set") throw coreError("hc_failed", "the connection closed");
        return reply;
      },
    },
    join(scratchDir(), "absent.json"),
  );
  await expect(lossy.open("/w/new")).rejects.toMatchObject({ code: "hc_failed" });
  expect(shape(core.value())).toEqual({ "": ["new"] });
  expect(core.addresses()).toHaveLength(1);
});

test("a dry run plans the space and starts nothing; a relative folder is refused", async () => {
  const core = repo();
  const planned = await api(core).open("/w/new", { dryRun: true });
  expect(planned.ops.map((op) => op.kind)).toEqual(["space.add", "tab.add"]);
  expect(runs(core)).toHaveLength(0);
  expect(shape(core.value())).toEqual({ site: ["shell"], feat: ["shell"] });
  const refused = await api(core)
    .open("w/new")
    .then(
      () => "resolved",
      (error: unknown) => (error instanceof DoritermError ? error.kind : String(error)),
    );
  expect(refused).toBe("usage");
  expect(runs(core)).toHaveLength(0);
});
