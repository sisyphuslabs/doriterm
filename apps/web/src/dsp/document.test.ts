import { describe, expect, test } from "bun:test";
import { DspDocument, type DspNode } from "./document.ts";

const col = (id: string, ...c: unknown[]) => ({ id, k: "col", c });
const text = (id: string, value: string) => ({ id, k: "text", p: { text: value } });
const ids = (node: DspNode): string[] => node.c.map((child) => child.id);

function surface(): DspDocument {
  const doc = new DspDocument("s1");
  doc.apply([["add", "main", "s1", null, col("main", text("a", "one"), text("b", "two"))]]);
  return doc;
}

describe("DspDocument", () => {
  test("a surface starts with only its root", () => {
    expect(new DspDocument("s1").root).toEqual({ id: "s1", k: "col", p: {}, c: [] });
  });

  test("add puts a whole subtree before a sibling or last", () => {
    const doc = surface();
    doc.apply([
      ["add", "c", "main", "b", text("c", "three")],
      ["add", "d", "main", null, text("d", "four")],
    ]);
    expect(ids(doc.root.c[0] as DspNode)).toEqual(["a", "c", "b", "d"]);
  });

  test("set merges props and a null deletes one", () => {
    const doc = surface();
    doc.apply([["set", "a", { tone: "info", text: null }]]);
    expect((doc.root.c[0] as DspNode).c[0]?.p).toEqual({ tone: "info" });
  });

  test("text appends and replaces, splice edits in place", () => {
    const doc = surface();
    doc.apply([
      ["text", "a", "append", " more"],
      ["splice", "b", 1, 1, "WO"],
    ]);
    const [a, b] = (doc.root.c[0] as DspNode).c;
    expect(a?.p["text"]).toBe("one more");
    expect(b?.p["text"]).toBe("tWOo");
  });

  test("move reorders and reparents, del removes a subtree", () => {
    const doc = surface();
    doc.apply([
      ["add", "dock", "s1", null, col("dock")],
      ["move", "a", "dock", null],
      ["move", "b", "main", "main"],
    ]);
    expect(ids(doc.root)).toEqual(["main", "dock"]);
    expect(ids(doc.root.c[1] as DspNode)).toEqual(["a"]);
    expect(
      doc.apply([
        ["del", "dock"],
        ["set", "a", {}],
      ]),
    ).toEqual([{ op: 1, msg: "unknown id a" }]);
  });

  test("an op that cannot apply is reported alone and the rest apply", () => {
    const doc = surface();
    const errors = doc.apply([
      ["set", "nope", {}],
      ["add", "a", "main", null, text("a", "again")],
      ["move", "main", "a", null],
      ["text", "a", "replace", "kept"],
      ["wobble"],
    ]);
    expect(errors.map((error) => error.op)).toEqual([0, 1, 2, 4]);
    expect((doc.root.c[0] as DspNode).c[0]?.p["text"]).toBe("kept");
  });

  test("a change leaves the nodes it did not touch as they were", () => {
    const doc = surface();
    const before = doc.root.c[0] as DspNode;
    doc.apply([["text", "b", "append", "!"]]);
    const after = doc.root.c[0] as DspNode;
    expect(after).not.toBe(before);
    expect(after.c[0]).toBe(before.c[0]);
    expect(after.c[1]).not.toBe(before.c[1]);
  });

  test("focus follows its node and ends with it", () => {
    const doc = surface();
    doc.apply([["focus", "b"]]);
    expect(doc.focus).toBe("b");
    doc.apply([["del", "b"]]);
    expect(doc.focus).toBeNull();
  });
});
