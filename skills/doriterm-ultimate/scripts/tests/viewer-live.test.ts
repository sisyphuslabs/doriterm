import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect, type Doriterm } from "../sdk.ts";
import { hcBinary, startLiveHc, type LiveHc } from "./support/live-hc.ts";
import { scratchDir } from "./support/scratch.ts";

describe.skipIf(hcBinary() === null)("dt.viewer against a real hc", () => {
  let core: LiveHc | undefined;
  let dt: Doriterm | undefined;
  beforeAll(async () => {
    core = await startLiveHc();
    dt = connect({ hc: { socket: core.socket }, home: core.home });
  });
  afterAll(async () => {
    await dt?.close();
    await core?.stop();
  });

  const sdk = (): Doriterm => {
    if (dt === undefined) throw new Error("no live core");
    return dt;
  };

  test("zoom, rotation and page are written into the props hc keeps", async () => {
    const pdf = await sdk().viewer.open("/srv/spec.pdf");
    const image = await sdk().viewer.open("/srv/shot.png");
    await sdk().viewer.gotoPage(pdf.pane, 4);
    await sdk().viewer.setZoom(pdf.pane, 1.5);
    await sdk().viewer.rotate(image.pane, 270);
    expect((await sdk().viewer.state(pdf.pane)).props).toEqual({
      path: "/srv/spec.pdf",
      page: 4,
      zoom: 1.5,
    });
    expect((await sdk().viewer.state(image.pane)).props["rotate"]).toBe(270);
    await sdk().viewer.close(pdf.pane);
    await sdk().viewer.close(image.pane);
  });

  test("find reads the file through hc on its machine and moves to the first match", async () => {
    const dir = scratchDir();
    writeFileSync(join(dir, "app.ts"), "const a = 1\nconst port = 80\n");
    const code = await sdk().viewer.open(join(dir, "app.ts"));
    const found = await sdk().viewer.find(code.pane, "port");
    expect(found.matches).toEqual([{ line: 2, text: "const port = 80" }]);
    await sdk().viewer.wrap(code.pane, true);
    expect((await sdk().viewer.state(code.pane)).props).toMatchObject({
      find: "port",
      scroll: { line: 2 },
      wrap: true,
    });
    await sdk().viewer.close(code.pane);
  });

  test("open writes viewer blocks hc keeps, list reads them back, close takes one out", async () => {
    const text = await sdk().viewer.open("/srv/notes.md");
    const image = await sdk().viewer.open("~/hero.png");
    expect([text.written, image.written]).toEqual([true, true]);
    expect(await sdk().viewer.list()).toMatchObject([
      { pane: text.pane, as: "text", path: "/srv/notes.md", tab: "notes.md" },
      { pane: image.pane, as: "image", path: "~/hero.png", tab: "hero.png" },
    ]);

    expect((await sdk().viewer.open("/srv/notes.md")).written).toBe(false);
    expect((await sdk().viewer.close(text.pane)).written).toBe(true);
    expect((await sdk().viewer.list()).map((each) => each.pane)).toEqual([image.pane]);

    await sdk().workspace.undo();
    expect((await sdk().viewer.list()).map((each) => each.path)).toEqual([
      "/srv/notes.md",
      "~/hero.png",
    ]);
  });
});
