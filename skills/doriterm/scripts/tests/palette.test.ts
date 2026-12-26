import { expect, test } from "bun:test";
import { join } from "node:path";
import { paletteApi } from "../src/palette.ts";
import { panelsApi } from "../src/panels.ts";
import { panesApi } from "../src/panes-api.ts";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, shape, space, tab } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const setup = () => {
  const core = fakeCore({
    spaces: [space("sp-home", "Home", [tab("tb-web", "web", "t2")])],
    remoteSpaces: { build: [space("sp-build", "Home", [tab("tb-api", "api", "t1")])] },
    terminals: [
      { address: "t2", name: "web" },
      { address: "build/t1", name: "api" },
    ],
    machines: [{ name: "build", state: "connected" }],
  });
  const deps = depsFor(core);
  const panes = panesApi(deps, panelsApi(core.rpc, "t9").focus);
  const workspace = workspaceApi(deps, join(scratchDir(), "none.json"));
  return { core, panes, palette: paletteApi({ ...deps, caller: "t9" }, panes, workspace) };
};

test("actions lists the desktop palette; what changes one device's own view says what to do instead", async () => {
  const { palette } = setup();
  const ids = palette.actions().map((action) => action.id);
  expect(ids).toEqual(expect.arrayContaining(["tab.new", "pane.split:right", "app.devices"]));
  expect(
    palette.actions().find((action) => action.id === "pane.split:right")?.instead,
  ).toBeUndefined();
  await expect(palette.run("app.zoom_in")).rejects.toMatchObject({ code: "unsupported" });
  await expect(palette.run("pane.swap:left", { pane: "t2" })).rejects.toMatchObject({
    hint: "name both panes: dt.workspace.swapPanes(a, b)",
  });
  await expect(palette.run("no.such")).rejects.toMatchObject({ code: "usage" });
});

test("New tab and Split start a shell in the folder and show it, as the app does", async () => {
  const { core, panes, palette } = setup();
  await palette.run("tab.new", { folder: "/srv/api" });
  await palette.run("pane.split:down", { pane: "t2", folder: "/srv/api" });
  const shells = core.calls().filter((call) => call.method === "terminal.run");
  expect(shells.map((call) => call.params)).toEqual([
    { cwd: "/srv/api", outlive_parent: true, caller: "t9" },
    { cwd: "/srv/api", outlive_parent: true, caller: "t9" },
  ]);
  const rows = await panes.list();
  expect(rows.filter((row) => row.kind === "terminal").map((row) => row.tab)).toEqual([
    "web",
    "web",
    "t102",
  ]);
  await expect(palette.run("tab.new", { dryRun: true })).rejects.toMatchObject({ code: "usage" });
});

test("a pane address runs the action in its own window, and a split's shell starts on that machine", async () => {
  const { core, panes, palette } = setup();
  const [api] = await panes.list({ on: "build" });
  const pane = api?.pane ?? "";
  await palette.run("pane.split:right", { pane });
  await palette.run("app.devices", { pane });
  await palette.run("app.open_file", { pane, path: "/srv/a.txt" });
  const [shell] = core.calls().filter((call) => call.method === "terminal.run");
  expect(shell?.params["on"]).toBe("build");
  const rows = await panes.list({ on: "build" });
  expect(rows.map((row) => `${row.tab}:${row.kind}`).toSorted()).toEqual([
    "api:devices",
    "api:file",
    "api:terminal",
    "api:terminal",
  ]);
  expect((await panes.list()).map((row) => row.tab)).toEqual(["web"]);
});

test.each(["pane.equalize", "tab.close"])("%s takes a pane address for its tab", async (id) => {
  const { core, panes, palette } = setup();
  await palette.run("app.sessions", { pane: "t2" });
  await workspaceApi(depsFor(core), join(scratchDir(), "none.json")).resizePane("t2", 0.8);
  const [web] = await panes.list();
  const change = await palette.run(id, { pane: web?.pane ?? "" });
  expect(change).toMatchObject({ machine: "local", written: true });
});

test.each([
  ["app.open_file", { path: "/srv/a.txt" }],
  ["app.open_browser", { url: "http://localhost:3000" }],
  ["app.open_files", { folder: "/srv" }],
  ["app.devices", {}],
  ["app.sessions", {}],
])("%s opens in the space it is given", async (id, given) => {
  const { core, palette } = setup();
  await palette.run("space.new", { name: "other" });

  await palette.run(id, { ...given, space: "other" });

  const { Home, other } = shape(core.value());
  expect([Home, other?.length]).toEqual([["web"], 1]);
});

test.each([
  ["pane.split:right", { pane: "t77" }],
  ["tab.new", { space: "nope" }],
])("a refused %s starts no shell", async (id, given) => {
  const { core, palette } = setup();
  await expect(palette.run(id, given)).rejects.toMatchObject({ kind: expect.any(String) });
  expect(core.calls().filter((call) => call.method === "terminal.run")).toEqual([]);
});

test("a split whose pane goes while its shell starts ends that shell", async () => {
  const { core, palette } = setup();
  const before = core.addresses();
  core.raceOnce(() => ({ spaces: [space("sp-home", "Home")] }));
  await expect(palette.run("pane.split:right", { pane: "t2" })).rejects.toMatchObject({
    code: "missing",
  });
  expect(core.addresses()).toEqual(before);
});

test("Open file, Devices, Sessions, Close pane and New space change the shared layout", async () => {
  const { core, panes, palette } = setup();
  const pdf = await palette.run("app.open_file", { path: "/srv/spec.pdf", pane: "t2" });
  expect(pdf).toMatchObject({ written: true });
  await palette.run("app.devices");
  await palette.run("app.sessions");
  await palette.run("space.new", { name: "agents" });
  expect(shape(core.value())).toEqual({ Home: ["web", "Devices", "Sessions"], agents: [] });
  const viewer = (await panes.list()).find((row) => row.kind === "pdf");
  await palette.run("pane.close", { pane: viewer?.pane ?? "" });
  expect((await panes.list()).map((row) => row.kind)).toEqual(["terminal", "devices", "sessions"]);
  await expect(palette.run("app.open_file", {})).rejects.toMatchObject({ code: "usage" });
});
