import { describe, expect, test } from "bun:test";
import { slashIndex, SlashKeyLog } from "./slash-highlight.ts";

const UP = "\u001b[A";
const DOWN = "\u001b[B";

/** The log after a `/`, and its marker. */
function afterSlash() {
  const log = new SlashKeyLog();
  const mark = log.typed("/", false).behind;
  if (mark === undefined) throw new Error("a slash sent no marker");
  return { log, mark };
}

describe("the slash menu's highlight before the extension answers (#4689)", () => {
  test("arrows move it at once, wrap, and are not counted twice once the extension has them", () => {
    const { log, mark } = afterSlash();
    for (const key of [DOWN, DOWN, DOWN, UP]) log.typed(key, true);
    expect(slashIndex({ index: 0, mark, moves: 0 }, log.keys, 3)).toBe(2);
    expect(slashIndex({ index: 2, mark, moves: 2 }, log.keys, 3)).toBe(2);
    expect(slashIndex({ index: 2, mark, moves: 4 }, log.keys, 3)).toBe(2);
  });

  test("the extension's position wins when it differs, and later arrows start from it", () => {
    const { log, mark } = afterSlash();
    log.typed(DOWN, true);
    expect(slashIndex({ index: 4, mark, moves: 1 }, log.keys, 6)).toBe(4);
    log.typed(DOWN, true);
    expect(slashIndex({ index: 4, mark, moves: 1 }, log.keys, 6)).toBe(5);
  });

  test("an arrow before the menu is on screen counts", () => {
    const { log, mark } = afterSlash();
    log.typed(DOWN, false);
    expect(slashIndex({ index: 0, mark, moves: 0 }, log.keys, 3)).toBe(1);
  });

  test("after a letter nothing is guessed until the answer for it is there", () => {
    const { log, mark } = afterSlash();
    log.typed(DOWN, true);
    const next = log.typed("r", true).behind;
    log.typed(DOWN, true);
    expect(slashIndex({ index: 1, mark, moves: 1 }, log.keys, 3)).toBe(1);
    expect(slashIndex({ index: 1, mark: next, moves: 0 }, log.keys, 3)).toBe(2);
  });

  test("after dropped input nothing is guessed until a new marker is answered", () => {
    const { log, mark } = afterSlash();
    log.typed(DOWN, true);
    log.dropped();
    expect(slashIndex({ index: 0, mark, moves: 0 }, log.keys, 3)).toBe(0);
    const next = log.typed(DOWN, true).before;
    expect(next).toBeNumber();
    expect(slashIndex({ index: 0, mark: next, moves: 0 }, log.keys, 3)).toBe(1);
  });

  test("an extension that answers no marker gets today's highlight, and ordinary typing sends none", () => {
    const { log } = afterSlash();
    log.typed(DOWN, true);
    expect(slashIndex({ index: 0, mark: undefined, moves: 0 }, log.keys, 3)).toBe(0);
    const plain = new SlashKeyLog();
    expect(["h", "i", " ", "\r", UP].map((key) => plain.typed(key, false))).toEqual([{}, {}, {}, {}, {}]);
  });
});
