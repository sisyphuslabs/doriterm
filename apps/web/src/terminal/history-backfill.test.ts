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

/**
 * A core whose history is `history` above `screen`, read as hc does: at most the lines asked for, and incomplete only
 * when a read reaches past a history that has `dropped` its oldest lines.
 */
function core(history: readonly string[], screen: readonly string[], dropped = false) {
  const asked: number[] = [];
  return {
    asked,
    call: async (_method: "terminal.read", params: { readonly lines: number }) => {
      asked.push(params.lines);
      const above = history.slice(Math.max(0, history.length - params.lines));
      return {
        text: [...above, ...screen].join("\n"),
        complete: !dropped || params.lines <= history.length,
        how: params.lines === 0 ? "screen" : "history",
      };
    },
  };
}

/**
 * A core whose program has printed the lines l-1 to l-6, of which the last two are its screen, and prints one more
 * between the two reads of each of the first `moves` looks.
 */
function printing(moves: number) {
  let printed = 6;
  let looks = 0;
  return {
    looks: () => looks,
    call: async (_method: "terminal.read", params: { readonly lines: number }) => {
      if (params.lines > 0) looks += 1;
      else if (looks <= moves) printed += 1;
      // A reader that never gives up ends here instead of holding the test.
      if (looks > 10) throw new Error("looked too often");
      const from = params.lines > 0 ? 1 : printed - 1;
      return { text: numbered("l", from, printed).join("\n"), complete: true, how: "history" };
    },
  };
}

/** Where a view with these history lines left off; its screen counts only for one without any. */
const past = (history: readonly string[]) => ({ history, screen: [] });

describe("catchUp", () => {
  test("a taller screen can hold the view's anchor and missed lines above the original repaint", async () => {
    const reads = core(["one"], ["two", "three", "four", "five", "$"]);
    const repaint = Promise.resolve(["four", "five", "$"]);
    expect(await catchUp(reads as never, "t1", past(["one", "two"]), repaint)).toEqual({
      kind: "recovered",
      lines: ["three"],
    });
    expect(await catchUp(reads as never, "t1", past(["one", "two", "three"]), repaint)).toEqual({
      kind: "none",
    });
  });

  test("growing a 40×5 screen to seven rows recovers both lines above a soft-wrapped repaint", async () => {
    const paint = ["A".repeat(41), "B".repeat(41), "$"];
    const reads = core(["one"], ["two", "three", ...paint]);
    expect(await catchUp(reads as never, "t1", past(["one"]), Promise.resolve(paint))).toEqual({
      kind: "recovered",
      lines: ["two", "three"],
    });
  });

  // hc 0.1.23 gives the last lines written as its screen, one for each row, also while the rows under them are empty.
  test("three painted lines on a screen of five rows: the two above them are history", async () => {
    const reads = core(["one"], ["two", "three", "four", "five", "$"]);
    const repaint = Promise.resolve(["four", "five", "$"]);
    expect(await catchUp(reads as never, "t1", past(["one"]), repaint)).toEqual({
      kind: "recovered",
      lines: ["two", "three"],
    });
  });

  test("a repaint that gives a wrapped line's rows one by one holds that line: it is not history besides (#5540)", async () => {
    const reads = core([], ["$ echo water the tomatoes", "tomatoes", "$"]);
    const repaint = Promise.resolve(["$ echo water", " the tomatoes", "tomatoes", "$"]);
    expect(await catchUp(reads as never, "t1", past([]), repaint)).toEqual({ kind: "none" });
  });

  test("the part of a wrapped line above the repaint's first row is history", async () => {
    const reads = core(["one"], ["two three four", "$"]);
    const repaint = Promise.resolve([" four", "$"]);
    expect(await catchUp(reads as never, "t1", past(["one"]), repaint)).toEqual({
      kind: "recovered",
      lines: ["two three"],
    });
  });

  test("that part is found also once newer output moved the repaint, and once the line has grown", async () => {
    const repaint = Promise.resolve([" four", "$ one", "$"]);
    const moved = core(["one"], ["two three four", "$ one", "$ seq", "1", "2", "$"]);
    expect(await catchUp(moved as never, "t1", past(["one"]), repaint)).toEqual({
      kind: "recovered",
      lines: ["two three"],
    });
    const grown = core(["one"], ["two three four five", "six"]);
    expect(await catchUp(grown as never, "t1", past(["one"]), Promise.resolve([" three", " four"]))).toEqual({
      kind: "recovered",
      lines: ["two"],
    });
  });

  test("a stream without a repaint is measured by the view at its own grid", async () => {
    const reads = core(["one", "two", "three"], ["$"]);
    const none = Promise.resolve(null);
    expect(await catchUp(reads as never, "t1", past(["one"]), none, past(["one", "two"]))).toEqual({
      kind: "recovered",
      lines: ["three"],
    });
  });

  test("what comes again lower on a screen painted whole is not extra history", async () => {
    const reads = core(["one"], ["four", "five", "four", "five", "$"]);
    const repaint = Promise.resolve(["four", "five", "four", "five", "$"]);
    expect(await catchUp(reads as never, "t1", past(["one"]), repaint)).toEqual({ kind: "none" });
  });

  test("reads more of the core's history until it reaches the view's place", async () => {
    const reads = core(numbered("l", 1, 3_000), ["$"]);
    const found = await catchUp(reads as never, "t1", past(numbered("l", 1, 2_000)));
    expect(found).toEqual({ kind: "recovered", lines: numbered("l", 2_001, 3_000) });
    expect(reads.asked.filter((lines) => lines > 0)).toEqual([READ_STEPS[0], READ_STEPS[1]]);
  });

  test("stops at a read the core could not fill: nothing older is there to find", async () => {
    const reads = core(numbered("l", 200, 300), ["$"]);
    const found = await catchUp(reads as never, "t1", past(numbered("l", 1, 100)));
    expect(found.kind).toBe("gap");
    expect(reads.asked.filter((lines) => lines > 0)).toEqual([READ_STEPS[0]]);
  });

  test("is a gap when the place lies beyond the largest read", async () => {
    const found = await catchUp(core(numbered("l", 1, 9_000), ["$"]) as never, "t1", past(numbered("l", 1, 100)));
    expect(found.kind).toBe("gap");
  });

  /** The connection went before anything had scrolled off the view's first screen (#5290). */
  describe("for a view with no history yet", () => {
    const unscrolled = { history: [], screen: ["$ print", ...numbered("l", 1, 20)] };

    test("reads on until it reaches the view's screen: every line comes back", async () => {
      const history = ["$ print", ...numbered("l", 1, 1_060)];
      const reads = core(history, numbered("l", 1_061, 1_100));
      expect(await catchUp(reads as never, "t1", unscrolled)).toEqual({ kind: "recovered", lines: history });
      expect(reads.asked.filter((lines) => lines > 0)).toEqual([READ_STEPS[0], READ_STEPS[1]]);
    });

    test("is a gap when the core has dropped the lines of that screen", async () => {
      const kept = numbered("l", 9_000, 11_800);
      expect(await catchUp(core(kept, ["$"], true) as never, "t1", unscrolled)).toEqual({ kind: "gap", lines: kept });
    });

    test("is a gap when that screen lies beyond the largest read", async () => {
      const reads = core(["$ print", ...numbered("l", 1, 9_000)], ["$"]);
      expect((await catchUp(reads as never, "t1", unscrolled)).kind).toBe("gap");
    });

    test("a prompt that comes again later is not taken for the screen the core has dropped", async () => {
      const kept = [...numbered("l", 9_000, 11_000), "~/work", "$ next", ...numbered("m", 1, 600)];
      const reads = core(kept, ["$"], true);
      expect((await catchUp(reads as never, "t1", { history: [], screen: ["~/work", "$"] })).kind).toBe("gap");
    });

    /** A job that prints the same heading before each round: the view stood in the first. */
    const heading = ["Build started", "Reading config", "Compiling", "Linking", "Running tests"];
    const rounds = (count: number, tests: number): string[] =>
      Array.from({ length: count }, (_, round) => [...heading, ...numbered(`round-${round + 1}`, 1, tests)]).flat();

    test.each([[heading], [[...heading, ...numbered("round-1", 1, 15)]]])(
      "a heading that comes again is not taken for the first one while the core holds more",
      async (screen) => {
        const history = rounds(3, 400);
        expect(await catchUp(core(history, ["$"]) as never, "t1", { history: [], screen })).toEqual({
          kind: "recovered",
          lines: history,
        });
      },
    );

    test("a heading that comes again is not taken for the first one, which the core has dropped", async () => {
      const screen = [...heading, ...numbered("round-1", 1, 15)];
      const kept = rounds(3, 1_000).slice(1_500);
      expect(await catchUp(core(kept, ["$"], true) as never, "t1", { history: [], screen })).toEqual({
        kind: "gap",
        lines: kept,
      });
    });

    test("after a clear with nothing printed since, nothing is said, though the core did drop lines", async () => {
      const left = { history: [], screen: ["$"] };
      expect(await catchUp(core([], ["$"], true) as never, "t1", left)).toEqual({ kind: "none" });
    });

    test.each([[["$"]], [unscrolled.screen]])("nothing printed meanwhile: nothing is added or said", async (screen) => {
      const reads = core([], screen);
      expect(await catchUp(reads as never, "t1", { history: [], screen })).toEqual({ kind: "none" });
      expect(reads.asked.filter((lines) => lines > 0)).toEqual([READ_STEPS[0]]);
    });

    test.each([300, 2_000])("a core that dropped nothing gives all its %i lines, found or not", async (count) => {
      const lines = numbered("redrawn", 1, count);
      expect(await catchUp(core(lines, ["$"]) as never, "t1", unscrolled)).toEqual({ kind: "recovered", lines });
    });

    test("long lines fill the core's rows with few lines: dropped ones are said to be missing all the same", async () => {
      const kept = numbered("long", 900, 1_200);
      expect((await catchUp(core(kept, ["$"], true) as never, "t1", unscrolled)).kind).toBe("gap");
    });

    test("a heading alone on the screen, come again beyond the largest read, is not taken for the first", async () => {
      const reads = core(rounds(3, 4_000), ["$"]);
      expect((await catchUp(reads as never, "t1", { history: [], screen: heading })).kind).toBe("gap");
    });

    test("after a clear, what was printed since is everything: nothing is said", async () => {
      const history = ["$ print", ...numbered("l", 1, 80)];
      expect(await catchUp(core(history, ["$"], true) as never, "t1", unscrolled)).toEqual({
        kind: "recovered",
        lines: history,
      });
    });

    test("a prompt alone does not show that a history begins with it: each command line would", async () => {
      const kept = ["$ make", ...numbered("l", 1, 80)];
      const left = { history: [], screen: ["$"] };
      expect(await catchUp(core(kept, ["$"], true) as never, "t1", left)).toEqual({ kind: "gap", lines: kept });
    });
  });

  /** Only a line or two had scrolled off the view's first screen when the connection went (#5293). */
  describe("for a view with a few lines of history", () => {
    const shown = numbered("l", 1, 29);

    test("a blank first line is not found again further down: every line comes back", async () => {
      const history = ["", ...numbered("l", 1, 1_072)];
      const reads = core(history, numbered("l", 1_073, 1_100));
      expect(await catchUp(reads as never, "t1", { history: [""], screen: shown })).toEqual({
        kind: "recovered",
        lines: history.slice(1),
      });
      expect(reads.asked.filter((lines) => lines > 0)).toEqual([READ_STEPS[0], READ_STEPS[1]]);
    });

    test("a prompt that comes again is not taken for the first one", async () => {
      const history = ["$", ...numbered("l", 1, 700), "$", ...numbered("m", 1, 172)];
      expect(await catchUp(core(history, ["$"]) as never, "t1", { history: ["$"], screen: shown })).toEqual({
        kind: "recovered",
        lines: history.slice(1),
      });
    });

    test("is a gap when the core has dropped lines since, though a prompt matches", async () => {
      const kept = [...numbered("l", 9_000, 11_000), "$", ...numbered("m", 1, 300)];
      expect(await catchUp(core(kept, ["$"], true) as never, "t1", { history: ["$"], screen: shown })).toEqual({
        kind: "gap",
        lines: kept,
      });
    });

    test("is a gap when the core holds more than the largest read", async () => {
      const reads = core(["", ...numbered("l", 1, 9_000)], ["$"]);
      expect((await catchUp(reads as never, "t1", { history: [""], screen: shown })).kind).toBe("gap");
    });

    test.each([false, true])(
      "nothing printed meanwhile: nothing is added or said (lines dropped before: %p)",
      async (dropped) => {
        const left = { history: ["top", "l-0"], screen: shown };
        expect(await catchUp(core(left.history, shown, dropped) as never, "t1", left)).toEqual({ kind: "none" });
      },
    );

    test("after a clear, what was printed since is everything: nothing is said", async () => {
      const left = { history: ["$ print"], screen: shown };
      const history = ["$ print", ...numbered("l", 1, 80)];
      expect(await catchUp(core(history, ["$"], true) as never, "t1", left)).toEqual({
        kind: "recovered",
        lines: history.slice(1),
      });
    });
  });

  test("output between the two reads: they are asked again, and the lines are those of one screen", async () => {
    const reads = printing(1);
    expect(await catchUp(reads as never, "t1", past(numbered("l", 1, 3)))).toEqual({
      kind: "recovered",
      lines: ["l-4", "l-5"],
    });
    expect(reads.looks()).toBe(2);
  });

  test("a core that prints through every look is a gap with nothing added, after three", async () => {
    const reads = printing(Number.POSITIVE_INFINITY);
    expect(await catchUp(reads as never, "t1", past(numbered("l", 1, 3)))).toEqual({ kind: "gap", lines: [] });
    expect(reads.looks()).toBe(3);
  });

  test("is a gap with nothing added when the core cannot be read", async () => {
    const failing = { call: async () => Promise.reject(new Error("closed")) };
    expect(await catchUp(failing as never, "t1", past(["a"]))).toEqual({ kind: "gap", lines: [] });
  });
});
