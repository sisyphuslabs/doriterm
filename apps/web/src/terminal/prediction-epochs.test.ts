import { describe, expect, test } from "bun:test";
import { confirmed, type Harness, harness } from "./testing/prediction-harness.ts";

const texts = (h: Harness): string[] => h.predictor.visible().map((cell) => cell.text);
const EXPIRY = 1000;

/** The host answers a submitted line: the cursor goes to the start of the next row, and the view says it wrote. */
const nextRow = (h: Harness): void => {
  h.screen.at = { row: h.screen.at.row + 1, col: 0 };
  h.predictor.wrote();
};

describe("epochs (design note D3)", () => {
  test("the first prediction after a fresh start is not drawn; once one is echoed the rest of its epoch is", () => {
    const h = harness();
    h.predictor.typed("a", "key");
    h.predictor.typed("b", "key");
    expect(texts(h)).toEqual([]);
    expect([h.screen.cell(0, 0), h.screen.cell(0, 1)]).toEqual([{ char: 0 }, { char: 0 }]);
    h.hostEchoes("a");
    expect(texts(h)).toEqual(["b"]);
    expect(h.predictor.visible().at(-1)).toMatchObject({ row: 0, col: 1 });
    h.hostEchoes("b");
    expect(texts(h)).toEqual([]);
    h.predictor.typed("c", "key");
    expect(texts(h)).toEqual(["c"]);
  });

  test("reset() starts an unconfirmed epoch: the next key is not drawn before its echo", () => {
    const h = harness();
    confirmed(h);
    h.predictor.typed("a", "key");
    expect(texts(h)).toEqual(["a"]);
    h.predictor.reset();
    expect(texts(h)).toEqual([]);
    h.predictor.typed("d", "key");
    expect(texts(h)).toEqual([]);
  });

  test("a key the host never echoes is drawn until expiry; after that reset every key is silent until one is echoed", () => {
    const h = harness();
    confirmed(h);
    h.predictor.typed("p", "key");
    expect(texts(h)).toEqual(["p"]);
    h.clock.now += EXPIRY;
    h.predictor.tick(h.clock.now);
    expect(texts(h)).toEqual([]);
    for (const key of "assword") {
      h.clock.now += 100;
      h.predictor.typed(key, "key");
      h.predictor.tick(h.clock.now);
      expect(texts(h)).toEqual([]);
    }
  });

  test("after a kill, the first echo of the new epoch confirms it and the keys after it are drawn again", () => {
    const h = harness();
    confirmed(h);
    h.predictor.typed("a", "key");
    h.clock.now += EXPIRY;
    h.predictor.tick(h.clock.now);
    h.predictor.typed("b", "key");
    h.predictor.typed("c", "key");
    expect(texts(h)).toEqual([]);
    h.hostEchoes("b");
    expect(texts(h)).toEqual(["c"]);
  });
});

describe("an unpredicted key starts a new epoch (P9, mosh become_tentative)", () => {
  test("review #1430: a, b, Left, the host echoes ab, then d: d is not drawn where the host will not put it", () => {
    const h = harness();
    confirmed(h);
    h.predictor.typed("a", "key");
    h.predictor.typed("b", "key");
    expect(h.predictor.typed("\u001B[D", "key")).toEqual({ kind: "refused", rule: "P1" });
    h.hostEchoes("ab");
    h.predictor.typed("d", "key");
    expect(texts(h)).toEqual([]);
    // The host's answer to Left then d: the cursor went back to col 2 and d was inserted there.
    h.screen.at = { row: 0, col: 2 };
    h.screen.echo("db");
    h.screen.at = { row: 0, col: 3 };
    h.predictor.wrote();
    expect(texts(h)).toEqual([]);
    h.clock.now += EXPIRY;
    h.predictor.tick(h.clock.now);
    expect(texts(h)).toEqual([]);
  });

  test("after an unpredicted key, the first echo in the new epoch makes predictions drawn again", () => {
    const h = harness();
    confirmed(h);
    h.predictor.typed("\u001B[D", "key");
    h.screen.at = { row: 0, col: 0 };
    h.predictor.wrote();
    h.predictor.typed("x", "key");
    h.predictor.typed("y", "key");
    expect(texts(h)).toEqual([]);
    h.hostEchoes("x");
    expect(texts(h)).toEqual(["y"]);
  });
});

describe("what a consumer sees of a prediction", () => {
  test("visible() and a verdict carry only row, col, text and width", () => {
    const h = harness();
    confirmed(h);
    const verdict = h.predictor.typed("a", "key");
    expect(verdict.kind === "predicted" ? Object.keys(verdict.cell).toSorted() : []).toEqual([
      "col",
      "row",
      "text",
      "width",
    ]);
    expect(h.predictor.visible().map((cell) => Object.keys(cell).toSorted())).toEqual([
      ["col", "row", "text", "width"],
    ]);
  });
});

describe("a submitted line starts a new epoch (mosh become_tentative on CR)", () => {
  test("a single write that scrolls the echo off the bottom row leaves no prediction on the next prompt (#3294)", () => {
    const h = harness();
    const row = h.screen.rows() - 1;
    h.screen.at = { row, col: 0 };
    h.screen.echo("$ ");
    h.predictor.reset();
    confirmed(h, "e");
    for (const key of "cho") h.predictor.typed(key, "key");
    h.predictor.typed("\r", "key");
    h.predictor.wrote(); // A write without cursor movement is not an answer.
    expect(texts(h)).toEqual(["c", "h", "o"]);

    // The pacer delivers the remaining echo and the new prompt together. Force the fake screen's wrap to scroll.
    h.screen.echo("cho");
    h.screen.at = { row, col: h.screen.cols() };
    h.hostEchoes("$ ");
    expect(h.screen.cursor()).toEqual({ row, col: 2 });
    expect(texts(h)).toEqual([]);
    expect(h.predictor.typed("x", "key")).toMatchObject({ cell: { row, col: 2 } });
    expect(texts(h)).toEqual([]);
  });

  test("a line that clears the screen leaves no prediction when the next prompt stands on the same row (#3294)", () => {
    const h = harness();
    h.screen.at = { row: 1, col: 0 };
    h.screen.echo("$ ");
    h.predictor.reset();
    confirmed(h, "c");
    for (const key of "lear;x") h.predictor.typed(key, "key");
    h.predictor.typed("\r", "key");
    expect(texts(h)).toEqual([..."lear;x"]);

    // One write: the rest of the echo, the cleared screen, a line of output, and the prompt back on row 1.
    h.screen.at = { row: 1, col: 2 };
    h.predictor.wrote();
    expect(texts(h)).toEqual([]);
  });

  test("the host leaving the input row retires drawn cells without waiting for expiry", () => {
    const h = harness();
    confirmed(h);
    h.predictor.typed("a", "key");
    h.predictor.typed("\r", "key");
    expect(texts(h)).toEqual(["a"]);
    nextRow(h);
    expect(texts(h)).toEqual([]);
  });

  test("a key typed after Enter is not drawn before its echo; the same key typed without Enter is", () => {
    const h = harness();
    confirmed(h);
    h.predictor.typed("\r", "key");
    nextRow(h);
    expect(h.predictor.typed("x", "key")).toMatchObject({ kind: "predicted", cell: { row: 1, col: 0 } });
    expect(texts(h)).toEqual([]);
    h.hostEchoes("x");
    h.predictor.typed("y", "key");
    expect(texts(h)).toEqual(["y"]);
    const control = harness();
    confirmed(control);
    control.predictor.typed("x", "key");
    expect(texts(control)).toEqual(["x"]);
  });

  test("the password prompt: no key typed after the command's Enter is ever drawn", () => {
    const h = harness();
    confirmed(h, "s");
    h.predictor.typed("\r", "key");
    nextRow(h);
    h.screen.echo("pw: ");
    h.predictor.wrote();
    for (const key of "secret") {
      h.clock.now += 100;
      h.predictor.typed(key, "key");
      h.predictor.tick(h.clock.now);
      expect([key, texts(h)]).toEqual([key, []]);
    }
  });

  test("LF, kitty-encoded Enter (with modifiers) and a pasted line each submit a line", () => {
    const submits: [string, "key" | "paste"][] = [
      ["\n", "key"],
      ["\u001B[13u", "key"],
      ["\u001B[13;5u", "key"],
      ["ls\r", "paste"],
    ];
    for (const [input, source] of submits) {
      const h = harness();
      confirmed(h);
      h.predictor.typed(input, source);
      nextRow(h);
      h.predictor.typed("x", "key");
      expect([JSON.stringify(input), texts(h)]).toEqual([JSON.stringify(input), []]);
    }
  });

  test("keys typed before Enter stay drawn until their echo, and that echo does not vouch for the keys after it", () => {
    const h = harness();
    confirmed(h);
    h.predictor.typed("a", "key");
    h.predictor.typed("b", "key");
    h.predictor.typed("\r", "key");
    expect(texts(h)).toEqual(["a", "b"]);
    expect(h.predictor.visible().at(-1)).toMatchObject({ row: 0, col: 2 });
    h.hostEchoes("ab");
    expect(texts(h)).toEqual([]);
    nextRow(h);
    h.predictor.typed("x", "key");
    expect(texts(h)).toEqual([]);
  });
});

test("output that changes no prediction leaves the drawn cells the same array, so nothing is drawn again", () => {
  const h = harness();
  confirmed(h);
  h.predictor.typed("s", "key");
  const drawn = h.predictor.visible();
  expect(drawn).toHaveLength(1);
  h.predictor.wrote();
  h.predictor.wrote();
  expect(h.predictor.visible()).toBe(drawn);
});
