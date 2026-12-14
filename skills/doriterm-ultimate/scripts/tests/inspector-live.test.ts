import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { connect, type Doriterm } from "../sdk.ts";
import { hcBinary, startLiveHc, type LiveHc } from "./support/live-hc.ts";

describe.skipIf(hcBinary() === null)("dt.inspector and dt.files against a real hc", () => {
  let core: LiveHc | undefined;
  let dt: Doriterm | undefined;
  beforeAll(async () => {
    core = await startLiveHc();
    dt = connect({ hc: { socket: core.socket }, home: core.home, caller: "t-review" });
  });
  afterAll(async () => {
    await dt?.close();
    await core?.stop();
  });
  const sdk = (): Doriterm => {
    if (dt === undefined) throw new Error("no live core");
    return dt;
  };

  test("reveal and show write the doriterm.ui document hc keeps beside the layout", async () => {
    await sdk().workspace.ensureSpace("site", { folder: "/srv/site" });
    const revealed = await sdk().files.reveal("/srv/site/src/app.ts", { space: "site" });
    expect(revealed).toMatchObject({ open: true, tab: "files", written: true });
    await sdk().inspector.show({ space: "site", tab: "changes" });

    const ui = await sdk().hc.callAny("doc.get", { name: "doriterm.ui" });
    expect(JSON.stringify(ui)).toContain('"expanded":["src"]');
    expect(await sdk().inspector.state({ space: "site" })).toMatchObject({
      open: true,
      tab: "changes",
      files: { folder: "/srv/site", expanded: ["src"], selected: ["src/app.ts"] },
    });
  });

  test("an agent's hold and its release land in the same document", async () => {
    expect(await sdk().panels.hold("local/tb1/p1")).toEqual({ written: true });
    expect(await sdk().panels.holds()).toEqual([
      { pane: "local/tb1/p1", kind: "agent", terminal: "t-review" },
    ]);
    expect(await sdk().panels.release("local/tb1/p1")).toEqual({ written: true });
    expect(await sdk().panels.holds()).toEqual([]);
  });

  test("git.show opens a diff pane in the layout hc keeps and selects the file in Changes", async () => {
    const shown = await sdk().git.show("src/app.ts", { space: "site" });
    const layout = JSON.stringify(await sdk().hc.callAny("doc.get", { name: "herdr-app" }));
    expect(layout).toContain('"mod":"doriterm.changes"');
    expect(layout).toContain('"path":"src/app.ts"');
    const ui = JSON.stringify(await sdk().hc.callAny("doc.get", { name: "doriterm.ui" }));
    expect(ui).toContain('"tab":"changes"');
    expect(shown.path).toBe("src/app.ts");
  });
});
