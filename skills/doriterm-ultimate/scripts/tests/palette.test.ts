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
    terminals: [{ address: "t2", name: "web" }],
  });
  const deps = depsFor(core);
  const panes = panesApi(deps, panelsApi(core.rpc, "t9").focus);
  const workspace = workspaceApi(deps, join(scratchDir(), "none.json"));
  return { core, panes, palette: paletteApi({ rpc: core.rpc, caller: "t9" }, panes, workspace) };
};

test("actions lists the desktop palette; what changes one device's own view says what to do instead", async () => {
  const { palette } = setup();
  const ids = palette.actions().map((action) => action.id);
  expect(ids).toEqual(expect.arrayContaining(["tab.new", "pane.split:right", "app.devices"]));
  expect(
    palette.actions().find((action) => action.id === "pane.split:right")?.instead,
  ).toBeUndefined();
  expect(palette.run("app.zoom_in")).rejects.toMatchObject({ code: "unsupported" });
  expect(palette.run("pane.swap:left", { pane: "t2" })).rejects.toMatchObject({
    hint: "name both panes: dt.workspace.swapPanes(a, b)",
  });
  expect(palette.run("no.such")).rejects.toMatchObject({ code: "usage" });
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
    "t101",
  ]);
  expect(palette.run("tab.new", { dryRun: true })).rejects.toMatchObject({ code: "usage" });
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
  expect(palette.run("app.open_file", {})).rejects.toMatchObject({ code: "usage" });
});
