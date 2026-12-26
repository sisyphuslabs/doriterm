import { expect, test } from "bun:test";
import type { Raw } from "../src/json.ts";
import { viewerApi } from "../src/viewer.ts";
import { depsFor, fakeCore, space } from "./support/fake-core.ts";

const SOURCE = "one\ntwo\nthree\nfour\n";

const window = (reads: Raw[] = []) => {
  const core = fakeCore({
    spaces: [space("sp-home", "Home")],
    terminals: [],
    answers: {
      "file.read": (params) => {
        reads.push(params);
        const lines = SOURCE.split("\n");
        const first = typeof params["offset"] === "number" ? params["offset"] : 1;
        const limit = typeof params["limit"] === "number" ? params["limit"] : lines.length;
        const part = lines.slice(first - 1, first - 1 + limit);
        return { text: part.join("\n"), first, last: first + part.length - 1, lines: 4 };
      },
    },
  });
  return viewerApi(depsFor(core));
};

test("select marks whole lines in the viewer's props, and copy returns them read on the file's machine", async () => {
  const reads: Raw[] = [];
  const viewer = window(reads);
  const code = await viewer.open("/srv/a.txt", { from: "box" });
  expect(await viewer.copy(code.pane)).toBe("");
  await viewer.select(code.pane, { startLine: 2, endLine: 3 });
  expect((await viewer.state(code.pane)).props["selection"]).toEqual({ startLine: 2, endLine: 3 });
  expect(await viewer.copy(code.pane)).toBe("two\nthree");
  expect((await viewer.select(code.pane, { startLine: 2, endLine: 3 })).written).toBe(false);
  expect(reads.at(-1)).toMatchObject({ path: "/srv/a.txt", on: "box" });
  expect(await viewer.copy(code.pane, { startLine: 4, endLine: 4 })).toBe("four");
  await viewer.select(code.pane, null);
  expect((await viewer.state(code.pane)).props["selection"]).toBeUndefined();
});

test("a backwards or zero range, or an image, is refused", async () => {
  const viewer = window();
  const code = await viewer.open("/srv/a.txt");
  const image = await viewer.open("/srv/a.png");
  await expect(viewer.select(code.pane, { startLine: 3, endLine: 2 })).rejects.toMatchObject({
    code: "usage",
  });
  await expect(viewer.copy(code.pane, { startLine: 0, endLine: 1 })).rejects.toMatchObject({
    code: "usage",
  });
  await expect(viewer.select(image.pane, { startLine: 1, endLine: 1 })).rejects.toMatchObject({
    code: "unsupported",
  });
  await expect(viewer.copy(image.pane)).rejects.toMatchObject({ code: "unsupported" });
});
