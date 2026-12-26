import { expect, test } from "bun:test";
import { join } from "node:path";
import { browserOpen } from "../src/browser-open.ts";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, shape, space, tab } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const home = () =>
  fakeCore({
    spaces: [space("sp-home", "Home", [tab("tb-web", "web", "t2")])],
    terminals: [{ address: "t2", name: "web" }],
  });

test("open puts the page in its own tab named by its host, once; undo takes it back", async () => {
  const core = home();
  const deps = depsFor(core);
  const open = browserOpen(deps);
  const first = await open("http://localhost:5173/app");
  expect(first.written).toBe(true);
  expect(first.pane).toMatch(/^local\/tb[0-9a-f]+\/p[0-9a-f]+$/);
  expect(shape(core.value())).toEqual({ Home: ["web", "localhost:5173"] });
  expect(JSON.stringify(core.value())).toContain(
    '"mod":"doriterm.browser","props":{"url":"http://localhost:5173/app"}',
  );
  const again = await open("http://localhost:5173/app");
  expect(again).toMatchObject({ written: false, pane: first.pane });
  await workspaceApi(deps, join(scratchDir(), "none.json")).undo();
  expect(shape(core.value())).toEqual({ Home: ["web"] });
});

test("beside a pane it splits that tab; anything but http or https is refused before a write", async () => {
  const core = home();
  const open = browserOpen(depsFor(core));
  const opened = await open("https://example.com", { beside: "t2", side: "down" });
  expect(opened.pane.startsWith("local/tb-web/")).toBe(true);
  expect(shape(core.value())).toEqual({ Home: ["web"] });
  await expect(open("file:///etc/passwd")).rejects.toMatchObject({ code: "usage" });
  await expect(open("javascript:alert(1)")).rejects.toMatchObject({ code: "usage" });
});
