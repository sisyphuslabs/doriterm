import { describe, expect, test } from "bun:test";
import { type Node } from "./node.ts";
import {
  equalize,
  equalizeAt,
  movePane,
  panesOf,
  remoteTerminalBlock,
  remoteTerminalOf,
  removePane,
  resizeAt,
  splitEvenly,
  splitPane,
  swapPanes,
} from "./tree.ts";

const block = (id: string, weight?: number): Node => ({
  content: { terminal: `t-${id}` },
  id,
  ...(weight === undefined ? {} : { size: { weight } }),
  type: "block",
});
const box = (type: "row" | "column", id: string, children: Node[], weight?: number): Node => ({
  children,
  id,
  ...(weight === undefined ? {} : { size: { weight } }),
  type,
});

describe("removing a pane", () => {
  test("gives its share to the pane it was split from and keeps every other node as it was", () => {
    const keep = box("column", "c", [block("x"), block("y")]);
    const root = box("row", "root", [block("a", 0.25), block("b", 0.25), keep]);
    const next = removePane(root, "b");
    expect(next).toEqual(box("row", "root", [block("a", 0.5), keep]));
    expect(next?.["children"]).toContain(keep);
  });

  test("a row left with one pane gives way to it, and that pane takes the row's slot", () => {
    const root = box("row", "root", [
      block("a", 0.5),
      box("column", "c", [block("x"), box("row", "r", [block("y"), block("z")])], 0.5),
    ]);
    const next = removePane(root, "z");
    expect(next).toEqual(box("row", "root", [block("a", 0.5), box("column", "c", [block("x"), block("y")], 0.5)]));
  });

  test("the first child's share goes to the next one, and the tab's root stays even with one pane", () => {
    const next = removePane(box("row", "root", [block("a", 0.5), block("b", 0.5)]), "a");
    expect(next).toEqual(box("row", "root", [block("b", 1)]));
    expect(panesOf(next ?? {}).map((pane) => pane.id)).toEqual(["b"]);
  });

  test("a container emptied by the close leaves its parent with every field it had, unknown ones included", () => {
    const parent = (children: Node[]): Node => ({ ...box("row", "root", children), gap: 2, "x-future": { added: 1 } });
    const root = parent([block("a"), block("b"), box("column", "c", [block("z")])]);
    expect(removePane(root, "z")).toEqual(parent([block("a"), block("b")]));
  });

  test("returns null for a pane that is not in the tree", () => {
    expect(removePane(box("row", "root", [block("a")]), "nope")).toBeNull();
  });
});

const stack = (active: string, ids: readonly string[]): Node => ({
  active,
  children: ids.map((id) => block(id)),
  id: "st",
  type: "stack",
});

describe("closing a stack's tab", () => {
  test("activates the tab that slides into its place, as herdr-app's remove_inner", () => {
    expect(removePane(stack("b", ["a", "b", "c"]), "b")?.["active"]).toBe("c");
  });

  test("activates the last tab when the closed one was last", () => {
    expect(removePane(stack("c", ["a", "b", "c"]), "c")?.["active"]).toBe("b");
  });

  test("keeps the active tab when another one closes", () => {
    expect(removePane(stack("a", ["a", "b", "c"]), "b")?.["active"]).toBe("a");
  });
});

describe("splitting along the parent's own axis", () => {
  test("keeps every field of the parent it rebuilds, herdr-app's and unknown ones", () => {
    const parent: Node = {
      ...box("row", "r", [block("a", 0.5), block("b", 0.5)], 0.5),
      gap: 2,
      "x-future-container": { added: "later" },
    };
    const root = box("column", "root", [block("top", 0.5), parent]);
    const next = splitPane(root, "a", "row", block("n"), "unused");
    expect(next).toEqual(
      box("column", "root", [
        block("top", 0.5),
        { ...parent, children: [block("a", 0.25), block("n", 0.25), block("b", 0.5)] },
      ]),
    );
  });
});

describe("resizing and equalizing", () => {
  const deep = box("column", "deep", [block("x"), block("y")]);
  const root = box("row", "root", [block("a", 0.5), box("column", "c", [block("b"), deep], 0.5)]);

  test("moving a deep line changes only its two neighbours, keeps their sum, and leaves the rest as it was", () => {
    const next = resizeAt(root, "deep", 0, 0.1);
    expect(next).toEqual(
      box("row", "root", [
        block("a", 0.5),
        box("column", "c", [block("b"), box("column", "deep", [block("x", 1.2), block("y", 0.8)])], 0.5),
      ]),
    );
    expect(Array.isArray(next?.["children"]) && next["children"][0]).toBe(
      Array.isArray(root["children"]) && root["children"][0],
    );
  });

  test("a line never squeezes a neighbour below its minimum share", () => {
    const next = resizeAt(root, "deep", 0, 5);
    expect(JSON.stringify(next)).toContain('"id":"y","size":{"weight":0.1}');
  });

  test("a line that does not exist, or that moves nothing, changes nothing", () => {
    expect(resizeAt(root, "deep", 1, 0.1)).toBeNull();
    expect(resizeAt(root, "a", 0, 0.1)).toBeNull();
    expect(resizeAt(root, "deep", 0, 0)).toBeNull();
  });

  test("equalize evens every row and column and leaves an even tree untouched", () => {
    const uneven = resizeAt(root, "deep", 0, 0.1) ?? root;
    const even = equalize(uneven);
    expect(even).toEqual(
      box("row", "root", [
        block("a", 1),
        box("column", "c", [block("b"), box("column", "deep", [block("x", 1), block("y", 1)])], 1),
      ]),
    );
    expect(equalize(even)).toBe(even);
  });

  test("equalizing one line evens only its two neighbours, and an even or missing line changes nothing", () => {
    const three = box("row", "three", [block("a", 1), block("b", 2), block("c", 3)]);
    expect(equalizeAt(three, "three", 1)).toEqual(
      box("row", "three", [block("a", 1), block("b", 2.5), block("c", 2.5)]),
    );
    expect(equalizeAt(root, "deep", 0)).toBeNull();
    expect(equalizeAt(three, "three", 2)).toBeNull();
    expect(equalizeAt(three, "gone", 0)).toBeNull();
  });
});

const row = (): Node => box("row", "root", [block("a"), block("b"), block("c")]);

describe("moving a pane within its tab (herdr-app's move_pane)", () => {
  test("onto a pane's right edge: it leaves its place to the pane it was split from, then halves the target's share", () => {
    expect(movePane(row(), "a", "c", "right", "s1")).toEqual(
      box("row", "root", [block("b", 2), block("c", 0.5), block("a", 0.5)]),
    );
  });

  test("onto the left edge it lands before the target, the halves as on the right", () => {
    expect(movePane(row(), "c", "a", "left", "s1")).toEqual(
      box("row", "root", [block("c", 0.5), block("a", 0.5), block("b", 2)]),
    );
  });

  test("onto a top or bottom edge across the row it wraps the target in a column that keeps the target's slot", () => {
    const sized = box("row", "root", [block("a", 0.25), block("b", 0.5), block("c", 0.25)]);
    expect(movePane(sized, "c", "a", "bottom", "s1")).toEqual(
      box("row", "root", [box("column", "s1", [block("a"), block("c")], 0.25), block("b", 0.75)]),
    );
    expect(movePane(sized, "c", "a", "top", "s1")).toEqual(
      box("row", "root", [box("column", "s1", [block("c"), block("a")], 0.25), block("b", 0.75)]),
    );
  });

  test("out of a column left with one pane, that pane takes the column's slot before the move lands", () => {
    const root = box("row", "root", [block("a", 0.5), box("column", "c", [block("x"), block("y")], 0.5)]);
    expect(movePane(root, "y", "a", "left", "s1")).toEqual(
      box("row", "root", [block("y", 0.25), block("a", 0.25), block("x", 0.5)]),
    );
  });

  test("keeps the panes' content, so the same terminals are drawn in their new places", () => {
    const moved = movePane(row(), "a", "c", "right", "s1") ?? {};
    expect(panesOf(moved).map((pane) => `${pane.id}:${pane.terminal}`)).toEqual(["b:t-b", "c:t-c", "a:t-a"]);
  });

  test("a pane onto itself, or a pane that is not in the tree, moves nothing", () => {
    expect(movePane(row(), "a", "a", "right", "s1")).toBeNull();
    expect(movePane(row(), "a", "zz", "right", "s1")).toBeNull();
    expect(movePane(row(), "zz", "a", "right", "s1")).toBeNull();
    expect(movePane(row(), "root", "a", "right", "s1")).toBeNull();
  });
});

describe("swapping two panes (herdr-app's Node::swap)", () => {
  test("each place keeps its size, so only where the two panes are drawn changes", () => {
    const root = box("row", "root", [
      block("a", 2),
      block("b", 0.5),
      box("column", "c", [block("x", 0.3), block("y")]),
    ]);
    expect(swapPanes(root, "a", "y")).toEqual(
      box("row", "root", [block("y", 2), block("b", 0.5), box("column", "c", [block("x", 0.3), block("a")])]),
    );
  });

  test("leaves every node off the two paths the object it was", () => {
    const keep = box("column", "c", [block("x"), block("y")]);
    const next = swapPanes(box("row", "root", [block("a"), block("b"), keep]), "a", "b");
    expect(next?.["children"]).toContain(keep);
  });

  test("a pane with itself, a container, or a pane not in the tree swaps nothing", () => {
    const root = box("row", "root", [block("a"), box("column", "c", [block("x"), block("y")])]);
    expect(swapPanes(root, "a", "a")).toBeNull();
    expect(swapPanes(root, "a", "c")).toBeNull();
    expect(swapPanes(root, "a", "zz")).toBeNull();
  });
});

const weights = (root: Node | null): unknown[] =>
  ((root?.["children"] ?? []) as Node[]).map((child) => (child["size"] as { weight: number } | undefined)?.weight ?? 1);

describe("opening a panel beside a pane (#3195)", () => {
  test("joins the row and every pane of it takes an equal share", () => {
    const one = splitEvenly(box("row", "r", [block("t", 1)]), "t", "row", block("hero"), "s1");
    const two = splitEvenly(one ?? box("row", "x", []), "hero", "row", block("spec"), "s2");
    expect(panesOf(two ?? box("row", "x", [])).map((pane) => pane.id)).toEqual(["t", "hero", "spec"]);
    expect(weights(two)).toEqual([1, 1, 1]);
  });

  test("closing the terminal then leaves herdr-app's rule: its share goes to the neighbour it was split from", () => {
    const thirds = box("row", "r", [block("t", 1), block("hero", 1), block("spec", 1)]);
    expect(weights(removePane(thirds, "t"))).toEqual([2, 1]);
  });

  test("a viewer opened into a row with no terminal left evens it out again", () => {
    const uneven = box("row", "r", [block("hero", 2), block("spec", 1)]);
    expect(weights(splitEvenly(uneven, "spec", "row", block("notes"), "s"))).toEqual([1, 1, 1]);
  });

  test("a split across the axis wraps the pane and leaves the outer row's shares alone", () => {
    const shares = box("row", "r", [block("a", 3), block("b", 1)]);
    const next = splitEvenly(shares, "b", "column", block("c"), "s");
    expect(weights(next)).toEqual([3, 1]);
    expect(weights(((next?.["children"] ?? []) as Node[])[1] ?? null)).toEqual([1, 1]);
  });
});

describe("a terminal another machine runs, shown as a pane", () => {
  test("its block is a panel naming the machine's core and the terminal there, read back as written", () => {
    const [pane] = panesOf(box("row", "r", [remoteTerminalBlock("p1", { machine: "id-box", terminal: "t3" })]));
    expect(pane?.terminal).toBeNull();
    expect(pane === undefined ? null : remoteTerminalOf(pane)).toEqual({ machine: "id-box", terminal: "t3" });
  });

  test("a block naming no machine or no terminal is not one, nor is another panel: no reader may guess whose it is", () => {
    const [unnamed, files, broken, byName] = panesOf(
      box("row", "r", [
        remoteTerminalBlock("p1", { machine: "", terminal: "t1" }),
        { content: { mod: "files", props: { machine: "id-box", terminal: "t3" } }, id: "p2", type: "block" },
        { content: { mod: "doriterm.terminal", props: { machine: "id-box" } }, id: "p3", type: "block" },
        { content: { mod: "doriterm.terminal", props: { on: "", terminal: "t3" } }, id: "p4", type: "block" },
      ]),
    );
    expect(unnamed === undefined ? null : remoteTerminalOf(unnamed)).toBeNull();
    expect(files === undefined ? null : remoteTerminalOf(files)).toBeNull();
    expect(broken === undefined ? null : remoteTerminalOf(broken)).toBeNull();
    expect(byName === undefined ? null : remoteTerminalOf(byName)).toBeNull();
  });
});
