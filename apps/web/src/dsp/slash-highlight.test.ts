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

  test("a program told of each key's events: a held arrow moves it again, and letting a key go changes nothing", () => {
    const { log, mark } = afterSlash();
    const released = [
      "\u001b[47;1:3u",
      "\u001b[1;1:3B",
      "\u001b[1;1:3A",
      "\u001b[13;1:3u",
      "\u001b[5;1:3~",
      "\u001b[97:65;2:3u",
    ];
    expect(log.typed("\u001b[47;1:3u", true)).toEqual({});
    log.typed(DOWN, true);
    for (const key of released) expect([key, log.typed(key, true)]).toEqual([key, {}]);
    expect(slashIndex({ index: 0, mark, moves: 0 }, log.keys, 6)).toBe(1);
    for (const key of ["\u001b[1;1:2B", "\u001b[1;65:2B", "\u001b[1;1:1A", "\u001b[1;1B"]) log.typed(key, true);
    expect(slashIndex({ index: 0, mark, moves: 0 }, log.keys, 6)).toBe(3);
    expect(log.keys.mark).toBe(mark);
  });

  test("letting a key go keeps the word: a letter behind it still sends its marker", () => {
    const { log } = afterSlash();
    log.typed("\u001b[47;1:3u", false);
    expect(log.typed("t", false).behind).toBeNumber();
  });

  test("an arrow with another key held is no move", () => {
    const { log, mark } = afterSlash();
    expect(log.typed("\u001b[1;2B", true).behind).toBe(mark + 1);
  });
});
