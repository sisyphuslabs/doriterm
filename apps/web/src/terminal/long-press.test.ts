import { afterEach, expect, test } from "bun:test";
import { edgeAt, rangeBetween } from "./long-press.ts";
import { type LongPressTerminal, longPressTerminal } from "./long-press-harness.test-support.ts";

const mounted: LongPressTerminal[] = [];
afterEach(() => {
  for (const terminal of mounted.splice(0)) terminal.restore();
});

/** What a drag from one x to another selects in a row of `text`; the harness draws each code unit 10 px wide. */
function dragged(text: string, from: number, to: number): string | undefined {
  const terminal = longPressTerminal(text);
  mounted.push(terminal);
  const { element } = terminal.wt;
  const start = edgeAt(element, { x: from, y: 10 });
  const end = edgeAt(element, { x: to, y: 10 });
  if (start === null || end === null) return undefined;
  return rangeBetween(element.ownerDocument, start, end)?.toString();
}

test.each([
  ["from the left of one character to the right of the next", 2, 18, "xx"],
  ["back over the same path", 18, 2, "xx"],
  ["short of the last character's middle", 2, 13, "x"],
  ["from past the first character's middle", 8, 18, "x"],
  ["within one half of a character", 1, 4, ""],
  ["past the end of the text", 32, 400, "yy"],
])("a drag takes a character once it is past its middle (#5110): %s", (_path, from, to, selected) => {
  expect(dragged("xx yy", from, to)).toBe(selected);
});

test.each([
  ["short of its middle", 38, "ok"],
  ["past its middle", 52, "ok\u{1f469}\u200d\u{1f4bb}"],
])("a drag onto an emoji of several code units takes all of it or none: %s", (_path, to, selected) => {
  expect(dragged("ok\u{1f469}\u200d\u{1f4bb} done", 2, to)).toBe(selected);
});
