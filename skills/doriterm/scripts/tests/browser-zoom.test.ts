import { expect, test } from "bun:test";
import { join } from "node:path";
import { browserOpen } from "../src/browser-open.ts";
import { browserZoom } from "../src/browser-zoom.ts";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, space, tab } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const home = () =>
  fakeCore({
    spaces: [space("sp-home", "Home", [tab("tb-web", "web", "t2")])],
    terminals: [{ address: "t2", name: "web" }],
  });

test("zoom lands in the browser pane's props beside its url, once; undo takes it back", async () => {
  const core = home();
  const deps = depsFor(core);
  const { pane } = await browserOpen(deps)("http://localhost:5173/");
  const zoom = browserZoom(deps);
  expect((await zoom(pane, 1.5)).written).toBe(true);
  expect(JSON.stringify(core.value())).toContain(
    '"props":{"url":"http://localhost:5173/","zoom":1.5}',
  );
  expect((await zoom(pane, 1.5)).written).toBe(false);
  await workspaceApi(deps, join(scratchDir(), "none.json")).undo();
  expect(JSON.stringify(core.value())).toContain('"props":{"url":"http://localhost:5173/"}');
});

test("a pane that is no browser pane, or a factor out of the app's bounds, is refused before a write", async () => {
  const core = home();
  const deps = depsFor(core);
  const { pane } = await browserOpen(deps)("https://example.com/");
  const before = JSON.stringify(core.value());
  const zoom = browserZoom(deps);
  await expect(zoom("t2", 2)).rejects.toMatchObject({ code: "usage" });
  for (const factor of [0.2, 5.5, Number.NaN])
    await expect(zoom(pane, factor)).rejects.toThrow("out of range");
  expect(JSON.stringify(core.value())).toBe(before);
});
