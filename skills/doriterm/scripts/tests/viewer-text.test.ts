import { expect, test } from "bun:test";
import { join } from "node:path";
import type { Raw } from "../src/json.ts";
import { findLines } from "../src/viewer-text.ts";
import { viewerApi } from "../src/viewer.ts";
import { workspaceApi } from "../src/workspace.ts";
import { depsFor, fakeCore, space } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const SOURCE = "const x = 1\nconst port = 80\n// PORT again\nexport default port\n";

const window = (reads: Raw[] = []) => {
  const core = fakeCore({
    spaces: [space("sp-home", "Home")],
    terminals: [],
    answers: {
      "file.read": (params) => {
        reads.push(params);
        return { text: SOURCE, first: 1, last: 4, lines: 4 };
      },
    },
  });
  const deps = depsFor(core);
  return {
    viewer: viewerApi(deps),
    undo: () => workspaceApi(deps, join(scratchDir(), "none.json")).undo(),
  };
};

test("find marks the query, moves the text viewer to the first match and returns every matching line", async () => {
  const reads: Raw[] = [];
  const { viewer } = window(reads);
  const code = await viewer.open("/srv/app.ts", { from: "box" });
  const found = await viewer.find(code.pane, "port");
  expect(found.matches).toEqual([
    { line: 2, text: "const port = 80" },
    { line: 3, text: "// PORT again" },
    { line: 4, text: "export default port" },
  ]);
  expect(reads[0]).toMatchObject({ path: "/srv/app.ts", on: "box" });
  expect((await viewer.state(code.pane)).props).toEqual({
    path: "/srv/app.ts",
    on: "box",
    find: "port",
    scroll: { line: 2 },
  });
  await viewer.find(code.pane, "");
  expect((await viewer.state(code.pane)).props).toEqual({
    path: "/srv/app.ts",
    on: "box",
    scroll: { line: 2 },
  });
});

test("go to line, scroll and wrap are props the viewer follows, and undo takes one back", async () => {
  const { viewer, undo } = window();
  const code = await viewer.open("/srv/app.ts");
  await viewer.gotoLine(code.pane, 40);
  await viewer.wrap(code.pane, true);
  expect((await viewer.state(code.pane)).props).toEqual({
    path: "/srv/app.ts",
    scroll: { line: 40 },
    wrap: true,
  });
  await undo();
  expect((await viewer.state(code.pane)).props["wrap"]).toBeUndefined();
  const image = await viewer.open("/srv/a.png");
  await viewer.scrollTo(image.pane, { x: 10, y: 300 });
  expect((await viewer.state(image.pane)).props["scroll"]).toEqual({ x: 10, y: 300 });
});

test("a PDF finds by itself; a line in an image, line 0 or a scroll without end is refused", async () => {
  const { viewer } = window();
  const pdf = await viewer.open("/srv/spec.pdf");
  const image = await viewer.open("/srv/a.png");
  expect((await viewer.find(pdf.pane, "scope")).matches).toBeUndefined();
  expect((await viewer.state(pdf.pane)).props["find"]).toBe("scope");
  await expect(viewer.gotoLine(image.pane, 3)).rejects.toMatchObject({ code: "unsupported" });
  await expect(viewer.gotoLine(pdf.pane, 0)).rejects.toMatchObject({ code: "usage" });
  await expect(viewer.scrollTo(image.pane, { x: Infinity, y: 0 })).rejects.toMatchObject({
    code: "usage",
  });
  await expect(viewer.wrap(pdf.pane, true)).rejects.toMatchObject({ code: "unsupported" });
});

test("findLines ignores case and counts lines from 1", () => {
  expect(findLines("a\nB b\nc", "b")).toEqual([{ line: 2, text: "B b" }]);
  expect(findLines("a\nb", "z")).toEqual([]);
});
