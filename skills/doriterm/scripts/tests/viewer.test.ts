import { expect, test } from "bun:test";
import { join } from "node:path";
import { browserOpen } from "../src/browser-open.ts";
import { browserZoom } from "../src/browser-zoom.ts";
import { isRaw, list, rawOf, type Raw } from "../src/json.ts";
import { viewerApi } from "../src/viewer.ts";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, shape, space, tab } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const home = () =>
  fakeCore({
    spaces: [space("sp-home", "Home", [tab("tb-web", "web", "t2")])],
    terminals: [{ address: "t2", name: "web" }],
  });

const blocksIn = (node: unknown): readonly Raw[] =>
  !isRaw(node) ? [] : node["type"] === "block" ? [node] : list(node, "children").flatMap(blocksIn);

const blocksOfTab = (value: Raw, name: string): readonly Raw[] =>
  list(value, "spaces")
    .flatMap((each) => list(rawOf(each), "tabs"))
    .map(rawOf)
    .filter((each) => each["name"] === name)
    .flatMap((each) => blocksIn(each["root"]));

test("open gives a file its own tab with the viewer the extension asks for, and list names it", async () => {
  const core = home();
  const viewer = viewerApi(depsFor(core));

  const opened = await viewer.open("~/work/hero.png");
  expect(opened.written).toBe(true);
  expect(shape(core.value())).toEqual({ Home: ["web", "hero.png"] });
  const [block] = blocksOfTab(core.value(), "hero.png");
  expect(block?.["content"]).toEqual({ mod: "doriterm.image", props: { path: "~/work/hero.png" } });

  const listed = await viewer.list();
  expect(listed).toEqual([
    {
      pane: opened.pane,
      as: "image",
      path: "~/work/hero.png",
      space: "Home",
      tab: "hero.png",
      props: { path: "~/work/hero.png" },
    },
  ]);
  expect(opened.pane).toMatch(/^local\/tb[0-9a-f]+\/p[0-9a-f]+$/);
});

test("a second open of the same file keeps the viewer there and writes nothing", async () => {
  const core = home();
  const viewer = viewerApi(depsFor(core));
  const first = await viewer.open("/srv/spec.pdf");
  const again = await viewer.open("/srv/spec.pdf");
  expect(again.written).toBe(false);
  expect(again.pane).toBe(first.pane);
  expect(again.notes).toEqual(["spec.pdf is already open in tab 'spec.pdf'"]);
  expect((await viewer.list()).map((each) => each.as)).toEqual(["pdf"]);
});

test("a file or page opened again after its view changed keeps the pane it has", async () => {
  const core = home();
  const deps = depsFor(core);
  const viewer = viewerApi(deps);
  const image = await viewer.open("/srv/hero.png");
  await viewer.setZoom(image.pane, 2);
  const page = await browserOpen(deps)("http://localhost:5173/");
  await browserZoom(deps)(page.pane, 1.5);

  const again = await viewer.open("/srv/hero.png");
  const elsewhere = await viewer.open("/srv/hero.png", { from: "box" });
  const reopened = await browserOpen(deps)("http://localhost:5173/");

  expect(again).toMatchObject({ written: false, pane: image.pane });
  expect(reopened).toMatchObject({ written: false, pane: page.pane });
  expect(elsewhere.written).toBe(true);
});

test("open beside a pane splits that tab, and close takes only the viewer out", async () => {
  const core = home();
  const viewer = viewerApi(depsFor(core));

  const opened = await viewer.open("/srv/notes.md", { beside: "t2", side: "down", from: "box" });
  expect(shape(core.value())).toEqual({ Home: ["web"] });
  const blocks = blocksOfTab(core.value(), "web");
  expect(blocks.map((each) => each["content"])).toEqual([
    { terminal: "t2" },
    { mod: "doriterm.file", props: { path: "/srv/notes.md", on: "box" } },
  ]);
  expect(opened.pane.startsWith("local/tb-web/")).toBe(true);
  expect((await viewer.list())[0]).toMatchObject({ as: "text", from: "box", tab: "web" });

  const closed = await viewer.close(opened.pane);
  expect(closed.written).toBe(true);
  expect(blocksOfTab(core.value(), "web").map((each) => each["content"])).toEqual([
    { terminal: "t2" },
  ]);
  expect(await viewer.list()).toEqual([]);
});

test("closing a viewer that is its tab's only pane removes the tab, and undo brings it back", async () => {
  const core = home();
  const deps = depsFor(core);
  const viewer = viewerApi(deps);
  const opened = await viewer.open("/srv/a.txt");
  await viewer.close(opened.pane);
  expect(shape(core.value())).toEqual({ Home: ["web"] });
  await workspaceApi(deps, join(scratchDir(), "absent.json")).undo();
  expect(shape(core.value())).toEqual({ Home: ["web", "a.txt"] });
});

test("close refuses a terminal pane, and open refuses a relative path", async () => {
  const viewer = viewerApi(depsFor(home()));
  await expect(viewer.close("local/tb-web/p-tb-web")).rejects.toMatchObject({ code: "usage" });
  await expect(viewer.open("notes.md")).rejects.toMatchObject({ code: "usage" });
});

test("a dry run plans the tab and writes nothing; a window with no space gets Home", async () => {
  const core = fakeCore({ spaces: [], terminals: [] });
  const viewer = viewerApi(depsFor(core));
  const planned = await viewer.open("/a.txt", { dryRun: true });
  expect(planned.ops.map((op) => op.kind)).toEqual(["space.add", "tab.add"]);
  expect(shape(core.value())).toEqual({});
  await viewer.open("/a.txt");
  expect(shape(core.value())).toEqual({ Home: ["a.txt"] });
});
