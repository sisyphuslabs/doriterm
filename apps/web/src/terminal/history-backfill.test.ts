import { describe, expect, test } from "bun:test";
import { ghosttyWasmUrl } from "@doriface/ghostty-wasm";
import { GhosttyCore } from "@wterm/ghostty";
import { backfillBytes, backfillOf, catchUp, missedLines, READ_STEPS, viewHistoryLines } from "./history-backfill.ts";
import { screenText } from "./screen-text.ts";

const numbered = (prefix: string, from: number, to: number): string[] =>
  Array.from({ length: to - from + 1 }, (_, index) => `${prefix}-${from + index}`);

describe("missedLines", () => {
  test("gives the core's lines after the view's newest one", () => {
    expect(missedLines(numbered("l", 1, 100), numbered("l", 1, 130))).toEqual(numbered("l", 101, 130));
  });

  test("gives nothing when the core holds no newer line", () => {
    expect(missedLines(numbered("l", 1, 100), numbered("l", 61, 100))).toEqual([]);
  });

  test("adds the rest of a line the view had wrapped onto its screen", () => {
    expect(missedLines(["a", "b", "cc"], ["a", "b", "ccdd", "e"])).toEqual(["dd", "e"]);
  });

  test("takes the place that matches furthest back over a later repeat, and the earlier one on a tie", () => {
    const view = ["x", "y", "p", "q"];
    expect(missedLines(view, ["x", "y", "p", "q", "n", "p", "q", "m"])).toEqual(["n", "p", "q", "m"]);
    expect(missedLines(["p", "q"], ["p", "q", "p", "q", "m"])).toEqual(["p", "q", "m"]);
  });

  test("is null when the view's place is not in the core's history", () => {
    expect(missedLines(numbered("l", 1, 100), numbered("l", 200, 300))).toBeNull();
  });
});

describe("backfillOf", () => {
  test("a place the core no longer holds is a gap, with what it still has added", () => {
    expect(backfillOf(["old"], { lines: ["new-1", "new-2"], whole: true })).toEqual({
      kind: "gap",
      lines: ["new-1", "new-2"],
    });
  });

  test("a place beyond a history cut at the rows asked for is a gap, with what was read added", () => {
    expect(backfillOf(["old"], { lines: ["new"], whole: false })).toEqual({ kind: "gap", lines: ["new"] });
  });
});

test("backfillBytes adds exactly its lines to a terminal's history, after what it held, and leaves the screen blank", async () => {
  expect(backfillBytes([], 24)).toBe("");
  const grid = await GhosttyCore.load({ wasmPath: ghosttyWasmUrl });
  grid.init(40, 5);
  const view = { bridge: grid } as never;
  grid.writeString("old-1\r\nold-2\r\nold-3\r\nold-4\r\nold-5\r\nold-6\r\n");
  const held = viewHistoryLines(view);
  grid.writeString("\u001b[H\u001b[J" + backfillBytes(["new-1", "new-2", "new-3"], grid.getRows()));
  expect(viewHistoryLines(view)).toEqual([...held, "new-1", "new-2", "new-3"]);
  expect(screenText(view as never).trim()).toBe("");
});

/** A core whose history is `history` above `screen`, read as hc does: at most the rows asked for. */
function core(history: readonly string[], screen: readonly string[]) {
  const asked: number[] = [];
  return {
    asked,
    call: async (_method: "terminal.read", params: { readonly lines: number }) => {
      asked.push(params.lines);
      const above = history.slice(Math.max(0, history.length - params.lines));
      return {
        text: [...above, ...screen].join("\n"),
        complete: params.lines <= history.length,
        how: params.lines === 0 ? "screen" : "history",
      };
    },
  };
}

const streamAt = (paintRows: number, rows: number) => ({
  terminal: { cols: 40, rows: paintRows },
  size: { cols: 40, rows },
});

describe("catchUp", () => {
  test("a taller screen can hold the view's anchor and missed lines above the original repaint", async () => {
    const reads = core(["one"], ["two", "three", "four", "five", "$"]);
    const repaint = Promise.resolve(["four", "five", "$"]);
    expect(await catchUp(reads as never, "t1", ["one", "two"], repaint, streamAt(3, 5))).toEqual({
      kind: "recovered",
      lines: ["three"],
    });
    expect(await catchUp(reads as never, "t1", ["one", "two", "three"], repaint, streamAt(3, 5))).toEqual({
      kind: "none",
    });
  });

  test("growing a 40×5 screen to seven rows recovers both lines above a soft-wrapped repaint", async () => {
    const paint = ["A".repeat(41), "B".repeat(41), "$"];
    const reads = core(["one"], ["two", "three", ...paint]);
    const stream = streamAt(5, 5);
    const pending = catchUp(reads as never, "t1", ["one"], Promise.resolve(paint), stream);
    stream.size = { cols: 40, rows: 7 };
    expect(await pending).toEqual({ kind: "recovered", lines: ["two", "three"] });
  });

  test("a repeat lower on a screen that did not grow is not extra history", async () => {
    const reads = core(["one"], ["two", "three", "four", "five", "$"]);
    const repaint = Promise.resolve(["four", "five", "$"]);
    expect(await catchUp(reads as never, "t1", ["one"], repaint, streamAt(5, 5))).toEqual({ kind: "none" });
  });

  test("reads more of the core's history until it reaches the view's place", async () => {
    const reads = core(numbered("l", 1, 3_000), ["$"]);
    const found = await catchUp(reads as never, "t1", numbered("l", 1, 2_000));
    expect(found).toEqual({ kind: "recovered", lines: numbered("l", 2_001, 3_000) });
    expect(reads.asked.filter((lines) => lines > 0)).toEqual([READ_STEPS[0], READ_STEPS[1]]);
  });

  test("stops at a read the core could not fill: nothing older is there to find", async () => {
    const reads = core(numbered("l", 200, 300), ["$"]);
    const found = await catchUp(reads as never, "t1", numbered("l", 1, 100));
    expect(found.kind).toBe("gap");
    expect(reads.asked.filter((lines) => lines > 0)).toEqual([READ_STEPS[0]]);
  });

  test("is a gap when the place lies beyond the largest read", async () => {
    const found = await catchUp(core(numbered("l", 1, 9_000), ["$"]) as never, "t1", numbered("l", 1, 100));
    expect(found.kind).toBe("gap");
  });

  test("is a gap with nothing added when the core cannot be read", async () => {
    const failing = { call: async () => Promise.reject(new Error("closed")) };
    expect(await catchUp(failing as never, "t1", ["a"])).toEqual({ kind: "gap", lines: [] });
  });
});
