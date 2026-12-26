import { expect, test } from "bun:test";
import { join } from "node:path";
import { viewerApi } from "../src/viewer.ts";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, space } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const window = () => {
  const core = fakeCore({ spaces: [space("sp-home", "Home")], terminals: [] });
  const deps = depsFor(core);
  return {
    viewer: viewerApi(deps),
    undo: () => workspaceApi(deps, join(scratchDir(), "none.json")).undo(),
  };
};

test("zoom, rotation and page land in the viewer's props, keeping every other prop", async () => {
  const { viewer } = window();
  const image = await viewer.open("/srv/hero.png");
  const pdf = await viewer.open("/srv/spec.pdf");

  await viewer.setZoom(image.pane, 2);
  await viewer.rotate(image.pane, 90);
  await viewer.setZoom(pdf.pane, "fit");
  await viewer.gotoPage(pdf.pane, 3);

  expect((await viewer.state(image.pane)).props).toEqual({
    path: "/srv/hero.png",
    zoom: 2,
    rotate: 90,
  });
  expect((await viewer.state(pdf.pane)).props).toEqual({
    path: "/srv/spec.pdf",
    zoom: "fit",
    page: 3,
  });
});

test("a value already shown writes nothing, and undo takes a view change back", async () => {
  const { viewer, undo } = window();
  const pdf = await viewer.open("/srv/spec.pdf");
  await viewer.gotoPage(pdf.pane, 2);
  const again = await viewer.gotoPage(pdf.pane, 2);
  expect(again.written).toBe(false);
  await viewer.gotoPage(pdf.pane, 5);
  await undo();
  expect((await viewer.state(pdf.pane)).props["page"]).toBe(2);
});

test("a control the viewer has not, or a value it cannot show, is refused before anything is written", async () => {
  const { viewer } = window();
  const text = await viewer.open("/srv/notes.md");
  const image = await viewer.open("/srv/hero.png");
  await expect(viewer.setZoom(text.pane, 2)).rejects.toMatchObject({ code: "unsupported" });
  await expect(viewer.gotoPage(image.pane, 2)).rejects.toMatchObject({ code: "unsupported" });
  await expect(viewer.setZoom(image.pane, 20)).rejects.toMatchObject({ code: "usage" });
  await expect(viewer.gotoPage(image.pane, 0)).rejects.toMatchObject({ code: "usage" });
  expect((await viewer.state(image.pane)).props).toEqual({ path: "/srv/hero.png" });
  await expect(viewer.state("local/tb/p-gone")).rejects.toMatchObject({ code: "missing" });
});
