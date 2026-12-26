import { describe, expect, test } from "bun:test";
import type { DspNode } from "./document.ts";
import { drawnRows, transcriptRows } from "./transcript-rows.ts";

const node = (id: string, k: string, c: readonly DspNode[] = [], p: DspNode["p"] = {}): DspNode => ({ id, k, p, c });

const TURN = [node("ask", "col"), node("t1", "tool"), node("t2", "tool"), node("reply", "col")];

describe("transcriptRows", () => {
  test("a turn is a row per message and per run of tool calls; a node outside a turn is a row of its own", () => {
    const rows = transcriptRows([node("notice", "md"), node("turn", "turn", TURN, { collapsed: true })]);
    expect(rows.map((row) => row.key)).toEqual(["notice", "ask", "turn/aside1", "reply"]);
    expect(rows.map((row) => row.finished)).toEqual([false, true, true, true]);
  });

  test("a turn with an action stays whole", () => {
    const rows = transcriptRows([node("turn", "turn", TURN, { actions: { click: "open" } })]);
    expect(rows.map((row) => row.key)).toEqual(["turn"]);
  });
});

describe("drawnRows", () => {
  const rows = transcriptRows(["a", "b", "c", "d", "e", "f"].map((id) => node(id, "md")));

  test("adds the rows the user acted in", () => {
    expect(drawnRows([3, 4], rows, new Set(["a"]), null)).toEqual([0, 3, 4]);
  });

  test("adds every row of a selection made in either direction", () => {
    expect(drawnRows([5], rows, new Set(), ["a", "c"])).toEqual([0, 1, 2, 5]);
    expect(drawnRows([5], rows, new Set(), ["c", "a"])).toEqual([0, 1, 2, 5]);
  });

  test("a selection whose row is gone adds nothing", () => {
    expect(drawnRows([5], rows, new Set(), ["gone", "c"])).toEqual([5]);
  });
});
