import { expect, test } from "bun:test";
import { LineLostReader } from "./line-lost.ts";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const WORDS = "[line to b lost; reconnecting...]";
/** As written by real cores of these versions. */
const FORMS = {
  "0.1.23": `\u0018\r\u001b[0m\u001b[2K${WORDS}`,
  "0.1.21 and 0.1.22": `\u0018\r\n${WORDS}\r\n`,
  "0.1.23 in a terminal narrower than the sentence": "\u0018\r\u001b[0m\u001b[2K[line lost]",
  "0.1.23 in one of 4 to 10 columns": "\u0018\r\u001b[0m\u001b[2Klost",
  "0.1.23 in one of 1 to 3 columns": "\u0018\r\u001b[0m\u001b[2K!",
};
const REPAINT = "\u0018\u001b[!p\u001b[H\u001b[2J$ ";
const read = (...chunks: readonly string[]) => {
  const reader = new LineLostReader();
  return chunks.map((chunk) => reader.read(bytes(chunk), "b"));
};

for (const [version, lost] of Object.entries(FORMS)) {
  test(`the sentence of core ${version} is found alone, behind output, before the repaint, and in two parts`, () => {
    expect(read(lost)).toEqual(["last"]);
    expect(read(`ls\r\n${lost}`)).toEqual(["last"]);
    expect(read(`ls\r\n${lost}${REPAINT}`)).toEqual(["earlier"]);
    expect(read("$ ", lost, REPAINT, lost, "$ ")).toEqual([null, "last", null, "last", null]);
    for (let at = 1; at < lost.length; at += 1) {
      const parts = read(lost.slice(0, at), lost.slice(at));
      expect([at, parts.filter((part) => part !== null).length, parts.at(-1)]).toEqual([at, 1, "last"]);
    }
  });
}

test("the sentence names the terminal's own machine", () => {
  const reader = new LineLostReader();
  const lost = FORMS["0.1.23"];
  expect([reader.read(bytes(lost), "studio"), reader.read(bytes(lost.replace(" b ", " studio ")), "studio")]).toEqual([
    null,
    "last",
  ]);
});

for (const [what, text] of [
  ["a line of text with just these words, as cores up to 0.1.20 write it", `\r\n${WORDS}\r\n`],
  ["the words in the middle of a line", `12:03 ${WORDS}\r\n`],
  ["the short words as a program writes a line", "\r\n[line lost]\r\n"],
  ["the short words behind the same erase without the cancel", "\r\u001b[0m\u001b[2K[line lost]"],
  ["the shortest word behind it", "\r\u001b[0m\u001b[2Klost"],
  ["the sign alone behind it", "\r\u001b[0m\u001b[2K!"],
  ["the shortest word and the sign as a program writes them", "\r\nlost\r\n!\r\n"],
  ["the words with more behind them", `\u0018\r\n${WORDS} again\r\n`],
  ["the words in colour", `\u0018\r\n\u001b[31m${WORDS}\r\n`],
  ["another machine's name", FORMS["0.1.23"].replace(" b ", " c ")],
  ["other words, as another version of the core may use", FORMS["0.1.23"].replace("lost", "down")],
] as const) {
  test(`${what}: not taken for it`, () => {
    expect(read(text, "more")).toEqual([null, null]);
  });
}
