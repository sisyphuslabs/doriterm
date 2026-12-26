import { expect, test } from "bun:test";
import { panelsApi } from "../src/panels.ts";
import type { Rpc } from "../src/rpc.ts";
import { docsCore } from "./support/docs-core.ts";

const PANE = "local/tb1/p1";
const LAYOUT = {
  spaces: [
    {
      id: "sp1",
      name: "Home",
      folder: "",
      tabs: [
        { id: "tb1", name: "web", root: { id: "p1", type: "block", content: { terminal: "t2" } } },
      ],
    },
  ],
};

test("an agent holds a pane, holding it again changes nothing, and release lets it go", async () => {
  const core = docsCore({ spaces: [] });
  const review = panelsApi(core.rpc, "t7");
  expect(await review.hold(PANE)).toEqual({ written: true });
  expect(await review.hold(PANE)).toEqual({ written: false });
  expect(await review.holds()).toEqual([{ pane: PANE, kind: "agent", terminal: "t7" }]);
  expect(await panelsApi(core.rpc, undefined).release(PANE)).toEqual({ written: true });
  expect(await review.holds()).toEqual([]);
  expect(await review.release(PANE)).toEqual({ written: false });
});

test("another agent's hold is refused as wrong_state, and every other field of the document is kept", async () => {
  const core = docsCore({ spaces: [] });
  await panelsApi(core.rpc, "t7").hold(PANE);
  await expect(panelsApi(core.rpc, "t9").hold(PANE)).rejects.toMatchObject({
    code: "held",
    kind: "wrong_state",
  });
  core.raceWith((value) => ({ ...value, inspector: { sp1: { open: true } } }));
  await panelsApi(core.rpc, "t7").hold("local/tb2/p2");
  expect(core.ui()).toEqual({
    inspector: { sp1: { open: true } },
    holds: {
      [PANE]: { kind: "agent", terminal: "t7" },
      "local/tb2/p2": { kind: "agent", terminal: "t7" },
    },
  });
});

test("a hold outside an hc terminal, or of something that is no pane address, is a usage error", async () => {
  const core = docsCore({ spaces: [] });
  await expect(panelsApi(core.rpc, undefined).hold(PANE)).rejects.toMatchObject({ code: "usage" });
  await expect(panelsApi(core.rpc, "t7").release("t3")).rejects.toMatchObject({
    code: "bad_address",
    kind: "usage",
  });
});

test("focus asks every device to show a pane of the window, stamped with its time and the agent", async () => {
  const core = docsCore(LAYOUT);
  const focus = panelsApi(core.rpc, "t7", () => 1_000).focus;
  expect(await focus(PANE)).toEqual({
    pane: PANE,
    at: 1_000,
    by: { kind: "agent", terminal: "t7" },
  });
  expect(core.ui()["focus"]).toEqual({
    pane: PANE,
    at: 1_000,
    by: { kind: "agent", terminal: "t7" },
  });
  await expect(panelsApi(core.rpc, undefined).focus("local/tb1/gone")).rejects.toMatchObject({
    code: "missing",
  });
});

test("a hold on another machine lives in that machine's document under the key the app reads, local/<tab>/<pane>", async () => {
  const here = docsCore({ spaces: [] });
  const box = docsCore({ spaces: [] });
  const rpc: Rpc = (method, params = {}) =>
    (params["on"] === "box" ? box : here).rpc(method, params);
  expect(await panelsApi(rpc, "t7").hold("box/tb2/p2")).toEqual({ written: true });
  expect(box.ui()).toEqual({ holds: { "local/tb2/p2": { kind: "agent", terminal: "t7" } } });
  expect(here.ui()).toEqual({});
  expect(await panelsApi(rpc, "t7").holds({ on: "box" })).toEqual([
    { pane: "box/tb2/p2", kind: "agent", terminal: "t7" },
  ]);
  expect(await panelsApi(rpc, undefined).release("box/tb2/p2")).toEqual({ written: true });
  expect(box.ui()).toEqual({ holds: {} });
});
