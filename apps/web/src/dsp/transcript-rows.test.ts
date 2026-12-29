import { describe, expect, test } from "bun:test";
import { canBeBare } from "./bare-row.tsx";
import type { DspNode } from "./document.ts";
import { GROUP_SIZE, rowGroups, transcriptRows } from "./transcript-rows.ts";

const node = (id: string, k: string, p: DspNode["p"] = {}, c: readonly DspNode[] = []): DspNode => ({
  id,
  k,
  p,
  c: [...c],
});
const text = (id: string): DspNode => node(id, "text", { text: id });
const rowsOf = (count: number) => transcriptRows(Array.from({ length: count }, (_, at) => text(`t${at}`)));

const rowOf = (message: DspNode) => {
  const row = transcriptRows([message])[0];
  if (row === undefined) throw new Error("no row");
  return row;
};

describe("rowGroups", () => {
  test("keeps every group but the last as it was when a row is added", () => {
    const before = rowGroups(rowsOf(GROUP_SIZE * 2 + 1), []);
    const rows = before.flatMap((group) => group.rows);
    const after = rowGroups([...rows, ...transcriptRows([text("new")])], before);
    expect(after.map((group, at) => group === before[at])).toEqual([true, true, false]);
  });

  test("leaves the other rows in their groups when one is taken out", () => {
    const before = rowGroups(rowsOf(GROUP_SIZE * 2), []);
    const rows = before.flatMap((group) => group.rows);
    const after = rowGroups(rows.slice(1), before);
    expect(after.map((group) => group.rows.length)).toEqual([GROUP_SIZE - 1, GROUP_SIZE]);
    expect(after[1]).toBe(before[1]);
  });
});

describe("canBeBare", () => {
  test("a message of text can", () => {
    expect(canBeBare(rowOf(node("m", "col", {}, [node("a", "md", { text: "hello" })])))).toBe(true);
  });
  test("one with a question cannot: find would not reach its words", () => {
    expect(canBeBare(rowOf(node("m", "col", {}, [node("a", "md", { text: "hello" }), node("q", "questions")])))).toBe(
      false,
    );
  });
});
