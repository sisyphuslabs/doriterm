import { describe, expect, test } from "bun:test";
import { keepPanes, shapePanes, tabShape, shapePanels } from "./tab-shape.ts";

const block = (id: string, terminal: string, weight?: number) => ({
  id,
  type: "block",
  content: { terminal },
  ...(weight === undefined ? {} : { size: { weight } }),
});
const remote = (terminal: string): string => `box/${terminal}`;

describe("tabShape: a tab's panes as its layout lays them out", () => {
  test("a row of a pane and a column keeps axes, weights and machine addresses", () => {
    const root = {
      id: "r",
      type: "row",
      children: [block("a", "t1", 2), { id: "c", type: "column", children: [block("b", "t2"), block("d", "t3")] }],
    };
    expect(tabShape(root, remote)).toEqual({
      kind: "split",
      axis: "row",
      parts: [
        { share: 2, shape: { kind: "pane", address: "box/t1" } },
        {
          share: 1,
          shape: {
            kind: "split",
            axis: "column",
            parts: [
              { share: 1, shape: { kind: "pane", address: "box/t2" } },
              { share: 1, shape: { kind: "pane", address: "box/t3" } },
            ],
          },
        },
      ],
    });
  });

  test("an empty block is left out; a pane that shows no terminal is a panel of the shape (#3171)", () => {
    const root = { id: "r", type: "row", children: [block("a", "t1"), { id: "p", type: "block", content: {} }] };
    expect(tabShape(root, (t) => t)).toEqual({ kind: "pane", address: "t1" });
    const panel = { kind: "panel", pane: "p", mod: "doriterm.devices", props: null } as const;
    expect(tabShape({ id: "p", type: "block", content: { mod: "doriterm.devices" } }, (t) => t)).toEqual(panel);
    const both = tabShape(
      {
        id: "r",
        type: "row",
        children: [block("a", "t1"), { id: "p", type: "block", content: { mod: "doriterm.devices" } }],
      },
      (t) => t,
    );
    expect(both === null ? [] : shapePanels(both)).toEqual([panel]);
    // A panel has no program to end, so keeping only live terminals keeps it.
    expect(both === null ? null : keepPanes(both, () => false)).toEqual(panel);
  });

  test("keepPanes drops ended panes and collapses what is left; shapePanes lists them in order", () => {
    const shape = tabShape({ id: "r", type: "row", children: [block("a", "t1"), block("b", "t2")] }, (t) => t);
    if (shape === null) throw new Error("no shape");
    expect(shapePanes(shape)).toEqual(["t1", "t2"]);
    expect(keepPanes(shape, (address) => address === "t2")).toEqual({ kind: "pane", address: "t2" });
    expect(keepPanes(shape, () => false)).toBeNull();
  });
});
