import { expect, test } from "bun:test";
import { join } from "node:path";
import { devicesApi } from "../src/devices.ts";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, shape, space, tab } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const home = () =>
  fakeCore({
    spaces: [space("sp-home", "Home", [tab("tb-web", "web", "t2")])],
    terminals: [{ address: "t2", name: "web" }],
  });

test("show adds a Devices tab holding the devices panel once, and a second show changes nothing", async () => {
  const core = home();
  const devices = devicesApi(depsFor(core));

  const first = await devices.show();
  expect(first.written).toBe(true);
  expect(shape(core.value())).toEqual({ Home: ["web", "Devices"] });
  expect(JSON.stringify(core.value())).toContain('"mod":"doriterm.devices"');

  const second = await devices.show();
  expect(second.written).toBe(false);
  expect(second.notes).toEqual(["Devices is already a tab in Home"]);
  expect(shape(core.value())).toEqual({ Home: ["web", "Devices"] });
});

test("a window with no space gets a Home space for it, and a dry run writes nothing", async () => {
  const core = fakeCore({ spaces: [], terminals: [] });
  const devices = devicesApi(depsFor(core));
  const planned = await devices.show({ dryRun: true });
  expect(planned.ops.map((op) => op.kind)).toEqual(["space.add", "tab.add"]);
  expect(shape(core.value())).toEqual({});
  await devices.show();
  expect(shape(core.value())).toEqual({ Home: ["Devices"] });
});

test("close takes the Devices tab out, a second close changes nothing, and undo brings it back", async () => {
  const core = home();
  const deps = depsFor(core);
  const devices = devicesApi(deps);
  await devices.show();
  expect(await devices.close({ dryRun: true })).toMatchObject({ written: false });
  expect(shape(core.value())).toEqual({ Home: ["web", "Devices"] });
  expect(await devices.close()).toMatchObject({ written: true, label: "close Devices" });
  expect(shape(core.value())).toEqual({ Home: ["web"] });
  expect(await devices.close()).toMatchObject({ written: false, notes: ["Devices is not open"] });
  await workspaceApi(deps, join(scratchDir(), "absent.json")).undo();
  expect(shape(core.value())).toEqual({ Home: ["web", "Devices"] });
});

test("the show is journaled like any workspace change, so undo takes the tab back", async () => {
  const core = home();
  const deps = depsFor(core);
  await devicesApi(deps).show();
  await workspaceApi(deps, join(scratchDir(), "absent.json")).undo();
  expect(shape(core.value())).toEqual({ Home: ["web"] });
});
