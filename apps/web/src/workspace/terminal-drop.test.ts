import type { JsonObject } from "@doriface/protocol";
import { childrenOf, idOf, panesOf, tabsOf, typeOf, type Node } from "@doriface/protocol/layout";
import { describe, expect, test } from "bun:test";
import { landsAfter, paneToTabWrite, tabDropWrite, terminalDropWrite } from "./terminal-drop.ts";

/** A layout document of one space whose tabs are rows of terminal panes (local addresses); pane ids are `p<terminal>`. */
const docOf = (tabs: readonly (readonly string[])[]): JsonObject => ({
  spaces: [
    {
      id: "spc",
      name: "",
      folder: "/w",
      tabs: tabs.map((terminals, index) => ({
        id: `tb${index}`,
        name: "",
        root: {
          id: `tb${index}`,
          type: "row",
          children: terminals.map((local) => ({ id: `p${local}`, type: "block", content: { terminal: local } })),
        },
      })),
    },
  ],
});

/** A tree as `row(a,column(b,c))` by terminal, so where each pane went reads at a glance. */
function outline(node: Node): string {
  const children = childrenOf(node);
  if (typeOf(node) === "block") return idOf(node).slice(1);
  return `${typeOf(node)}(${children.map(outline).join(",")})`;
}

/** Each tab of the document as `tab:outline`. */
const tabs = (doc: JsonObject | null | undefined): string[] =>
  doc === null || doc === undefined ? [] : tabsOf(doc).map((tab) => `${tab.id}:${outline(tab.root)}`);

const fresh = { pane: "pnew", container: "s-new" };

describe("a terminal dropped from the sidebar onto a pane", () => {
  test("from another tab, on an edge: it leaves that tab, which goes with its last pane, and splits the target", () => {
    const doc = docOf([["t1", "t2"], ["t3"]]);
    const right = terminalDropWrite(doc, "t3", { tab: "tb0", target: "pt2", zone: "right" }, fresh);
    expect(tabs(right?.doc)).toEqual(["tb0:row(t1,t2,t3)"]);
    expect(right?.pane).toBe("pt3");
    const top = terminalDropWrite(doc, "t3", { tab: "tb0", target: "pt1", zone: "top" }, fresh);
    expect(tabs(top?.doc)).toEqual(["tb0:row(column(t3,t1),t2)"]);
  });

  test("from a tab of several panes: that tab keeps the others", () => {
    const doc = docOf([["t1"], ["t2", "t3"]]);
    const left = terminalDropWrite(doc, "t3", { tab: "tb0", target: "pt1", zone: "left" }, fresh);
    expect(tabs(left?.doc)).toEqual(["tb0:row(t3,t1)", "tb1:row(t2)"]);
  });

  test("from another tab, in the middle: the two trade places, each keeping its tab", () => {
    const doc = docOf([
      ["t1", "t2"],
      ["t3", "t4"],
    ]);
    const swap = terminalDropWrite(doc, "t3", { tab: "tb0", target: "pt2", zone: "swap" }, fresh);
    expect(tabs(swap?.doc)).toEqual(["tb0:row(t1,t3)", "tb1:row(t2,t4)"]);
    expect(swap?.pane).toBe("pt3");
  });

  test("from the same tab: it moves as a dragged pane does", () => {
    const doc = docOf([["t1", "t2", "t3"]]);
    expect(tabs(terminalDropWrite(doc, "t1", { tab: "tb0", target: "pt3", zone: "right" }, fresh)?.doc)).toEqual([
      "tb0:row(t2,t3,t1)",
    ]);
    expect(tabs(terminalDropWrite(doc, "t1", { tab: "tb0", target: "pt3", zone: "swap" }, fresh)?.doc)).toEqual([
      "tb0:row(t3,t2,t1)",
    ]);
  });

  test("shown by no pane: it gets a new pane, and in the middle takes the target's place", () => {
    const doc = docOf([["t1", "t2"]]);
    const below = terminalDropWrite(doc, "t9", { tab: "tb0", target: "pt2", zone: "bottom" }, fresh);
    expect(tabs(below?.doc)).toEqual(["tb0:row(t1,column(t2,new))"]);
    expect(below?.pane).toBe("pnew");
    const instead = terminalDropWrite(doc, "t9", { tab: "tb0", target: "pt2", zone: "swap" }, fresh);
    expect(tabs(instead?.doc)).toEqual(["tb0:row(t1,new)"]);
    expect(instead === null ? [] : panesOf(tabsOf(instead.doc)[0]?.root ?? {}).map((pane) => pane.terminal)).toEqual([
      "t1",
      "t9",
    ]);
  });

  test("writes nothing on its own pane, on a target that is gone, or with no document", () => {
    const doc = docOf([["t1", "t2"]]);
    expect(terminalDropWrite(doc, "t2", { tab: "tb0", target: "pt2", zone: "left" }, fresh)).toBeNull();
    expect(terminalDropWrite(doc, "t9", { tab: "tb0", target: "pgone", zone: "left" }, fresh)).toBeNull();
    expect(terminalDropWrite(doc, "t9", { tab: "tb-gone", target: "pt1", zone: "left" }, fresh)).toBeNull();
    expect(terminalDropWrite(null, "t9", { tab: "tb0", target: "pt1", zone: "left" }, fresh)).toBeNull();
  });
});

const paneContents = (doc: JsonObject | null | undefined): unknown[] =>
  doc === null || doc === undefined
    ? []
    : tabsOf(doc).flatMap((tab) => panesOf(tab.root).map((pane) => pane.terminal ?? pane.props));

describe("a terminal of another machine dropped onto a pane", () => {
  test("it lands as a borrowed pane naming its machine's core, beside the target or in its place, and no pane here is taken for it", () => {
    // t2 here is not build-box's t2: the tab's own pane stays where it is.
    const doc = docOf([["t1", "t2"]]);
    const right = terminalDropWrite(doc, "t2", { tab: "tb0", target: "pt1", zone: "right" }, fresh, "id-box");
    expect(paneContents(right?.doc)).toEqual(["t1", { machine: "id-box", terminal: "t2" }, "t2"]);
    expect(right?.pane).toBe("pnew");
    const instead = terminalDropWrite(doc, "t2", { tab: "tb0", target: "pt1", zone: "swap" }, fresh, "id-box");
    expect(paneContents(instead?.doc)).toEqual([{ machine: "id-box", terminal: "t2" }, "t2"]);
  });

  test("dropped again in the same document it moves as any pane does, keeping its id, and never lands twice", () => {
    const doc = docOf([["t1", "t2"], ["t3"]]);
    const once = terminalDropWrite(doc, "t9", { tab: "tb0", target: "pt2", zone: "right" }, fresh, "id-box")?.doc;
    const again = terminalDropWrite(
      once ?? null,
      "t9",
      { tab: "tb1", target: "pt3", zone: "top" },
      { pane: "p2", container: "s2" },
      "id-box",
    );
    expect(paneContents(again?.doc)).toEqual(["t1", "t2", { machine: "id-box", terminal: "t9" }, "t3"]);
    expect(again?.pane).toBe("pnew");
    // Another machine's t9 is another terminal: it gets a pane of its own.
    const other = terminalDropWrite(
      once ?? null,
      "t9",
      { tab: "tb1", target: "pt3", zone: "top" },
      { pane: "p2", container: "s2" },
      "id-far",
    );
    expect(other?.pane).toBe("p2");
  });
});

describe("a split tab dragged from the strip onto a pane of another tab", () => {
  test("on an edge: all its panes, as arranged, split the target's place, and the tab goes", () => {
    const doc = docOf([
      ["t1", "t2"],
      ["t3", "t4"],
    ]);
    const at = (zone: "left" | "right" | "top" | "bottom") =>
      tabs(tabDropWrite(doc, "tb1", { tab: "tb0", target: "pt1", zone }, "s-new"));
    expect(at("left")).toEqual(["tb0:row(row(t3,t4),t1,t2)"]);
    expect(at("right")).toEqual(["tb0:row(t1,row(t3,t4),t2)"]);
    expect(at("top")).toEqual(["tb0:row(column(row(t3,t4),t1),t2)"]);
    expect(at("bottom")).toEqual(["tb0:row(column(t1,row(t3,t4)),t2)"]);
  });

  test("in the middle: its panes take the target's place, and the target becomes its tab's only pane", () => {
    const doc = docOf([
      ["t1", "t2"],
      ["t3", "t4"],
    ]);
    const swap = tabDropWrite(doc, "tb1", { tab: "tb0", target: "pt2", zone: "swap" }, "s-new");
    expect(tabs(swap)).toEqual(["tb0:row(t1,row(t3,t4))", "tb1:row(t2)"]);
  });

  test("a tab of one pane brings that pane alone, on an edge or in the target's place", () => {
    const doc = docOf([["t1", "t2"], ["t3"]]);
    expect(tabs(tabDropWrite(doc, "tb1", { tab: "tb0", target: "pt1", zone: "left" }, "s-new"))).toEqual([
      "tb0:row(t3,t1,t2)",
    ]);
    expect(tabs(tabDropWrite(doc, "tb1", { tab: "tb0", target: "pt2", zone: "swap" }, "s-new"))).toEqual([
      "tb0:row(t1,t3)",
      "tb1:row(t2)",
    ]);
  });

  test("writes nothing onto its own tab, a target or tab that is gone, or no document", () => {
    const doc = docOf([["t1", "t2"], ["t3"]]);
    expect(tabDropWrite(doc, "tb0", { tab: "tb0", target: "pt1", zone: "left" }, "s-new")).toBeNull();
    expect(tabDropWrite(doc, "tb0", { tab: "tb1", target: "pgone", zone: "left" }, "s-new")).toBeNull();
    expect(tabDropWrite(doc, "tb-gone", { tab: "tb0", target: "pt1", zone: "left" }, "s-new")).toBeNull();
    expect(tabDropWrite(null, "tb0", { tab: "tb1", target: "pt3", zone: "left" }, "s-new")).toBeNull();
  });
});

describe("a split pane dragged onto the tab strip", () => {
  test("leaves its tab for a new tab right after it, keeping its pane id and terminal", () => {
    const doc = docOf([["t1", "t2"], ["t3"]]);
    const moved = paneToTabWrite(doc, "tb0", "pt2", "tbn");
    expect(tabs(moved?.doc)).toEqual(["tb0:row(t1)", "tbn:row(t2)", "tb1:row(t3)"]);
    expect(moved?.tab).toBe("tbn");
    expect(moved?.pane).toBe("pt2");
  });

  test("from a pinned tab, lands after the last pinned tab, never between pinned ones", () => {
    const doc = docOf([["t1", "t2"], ["t3"], ["t4"]]);
    const moved = paneToTabWrite(doc, "tb0", "pt1", "tbn", new Set(["tb0", "tb1"]));
    expect(tabs(moved?.doc)).toEqual(["tb0:row(t2)", "tb1:row(t3)", "tbn:row(t1)", "tb2:row(t4)"]);
  });

  test("writes nothing for a tab of one pane, a pane or tab that is gone, or no document", () => {
    const doc = docOf([["t1", "t2"], ["t3"]]);
    expect(paneToTabWrite(doc, "tb1", "pt3", "tbn")).toBeNull();
    expect(paneToTabWrite(doc, "tb0", "pgone", "tbn")).toBeNull();
    expect(paneToTabWrite(doc, "tb-gone", "pt1", "tbn")).toBeNull();
    expect(paneToTabWrite(null, "tb0", "pt1", "tbn")).toBeNull();
  });
});

/** A strip of `count` tabs `t0`, `t1`, ..., the first `pinned` of them pinned. */
const shown = (pinned: number, count: number) =>
  Array.from({ length: count }, (_, at) => ({ key: `t${at}`, pinned: at < pinned }));

describe("landsAfter", () => {
  test("a pane leaving a tab lands right after it, as paneToTabWrite adds the tab", () => {
    expect(landsAfter(shown(0, 3), "t1")).toBe("t1");
  });

  test("a pane leaving a pinned tab lands after the last pinned tab, never between pinned tabs", () => {
    expect(landsAfter(shown(3, 4), "t0")).toBe("t2");
  });

  test("a tab the strip does not show has no landing place", () => {
    expect(landsAfter(shown(0, 2), "gone")).toBeNull();
  });
});
