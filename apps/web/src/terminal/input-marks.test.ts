import { expect, test } from "bun:test";
import { HEADER_BYTES, readInputMark } from "@doriface/protocol";
import { InputMarks, type Typed } from "./input-marks.ts";

const KEY: Typed = {
  core: "00d1f2a3b4c5d6e7",
  at: 5,
  paste: false,
  behindPaste: false,
  behindUpload: false,
  lineBegun: false,
  nth: 1,
};
const PASTE: Typed = { ...KEY, paste: true };
const KB = 1024;
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const markOf = (piece: { readonly mark: Uint8Array } | undefined) =>
  readInputMark(piece?.mark.subarray(HEADER_BYTES) ?? bytes(""));

test("a paste of 20 KB goes in 2 pieces, both marked as one with line breaks", () => {
  const sizes = [16 * KB, 4 * KB];
  const marks = new InputMarks(4);
  marks.pieces(bytes("a"), KEY);
  const text = bytes(`${"x".repeat(20 * KB - 1)}\r`);
  const pieces = marks.pieces(text, PASTE);
  expect(pieces.map((piece) => piece.bytes.byteLength)).toEqual([...sizes]);
  expect(Buffer.compare(Buffer.concat(pieces.map((piece) => piece.bytes)), text)).toBe(0);
  const read = pieces.map(markOf);
  expect(read.map((mark) => mark?.n)).toEqual(sizes.map((_, at) => at + 1));
  for (const mark of read) expect(mark).toMatchObject({ core: PASTE.core, at: 5, paste: true, breaks: true });
});

test("a key's Enter is no paste with a line break, and nothing typed is nothing marked", () => {
  const marks = new InputMarks(4);
  expect(markOf(marks.pieces(bytes("\r"), KEY)[0])?.breaks).toBe(false);
  expect(marks.pieces(bytes(""), KEY)).toEqual([]);
  expect(markOf(marks.pieces(bytes("a"), KEY)[0])?.n).toBe(1);
});

test("what no host will refuse any more is forgotten, oldest first", () => {
  const marks = new InputMarks(4);
  for (const nth of [1, 2, 3]) marks.pieces(bytes("k"), { ...KEY, nth });
  marks.settle(({ nth }) => nth !== 2);
  expect(marks.sent.map(({ nth }) => nth)).toEqual([2, 3]);
  expect([marks.refused(0), marks.refused(2)?.nth]).toEqual([undefined, 3]);
});

test("a refusal says whether the line's beginning arrived, and what of a paste did", () => {
  const marks = new InputMarks(4);
  marks.pieces(bytes("a"), KEY);
  marks.pieces(bytes("b"), { ...KEY, lineBegun: true });
  marks.pieces(new Uint8Array(40 * KB), PASTE);
  const none = { nth: 1, paste: undefined, pasteOpen: false };
  expect(marks.refused(0)).toEqual({ started: false, what: "typing", ...none });
  expect(marks.refused(1)).toEqual({ started: true, what: "typing", ...none });
  const paste = { nth: 1, what: "paste", pasteOpen: false } as const;
  expect(marks.refused(2)).toEqual({ started: false, paste: { first: 2, typedBytes: 0 }, ...paste });
  expect(marks.refused(4)).toEqual({ started: true, paste: { first: 2, typedBytes: 32 * KB }, ...paste });
  expect(marks.refused(5)).toBeUndefined();
});

test("a paste in paste mode that was refused in the middle still owes its end mark; one refused whole does not", () => {
  const marks = new InputMarks(4);
  marks.pieces(bytes(`\u001b[200~${"x".repeat(20 * KB)}\u001b[201~`), PASTE);
  expect([marks.refused(1)?.pasteOpen, marks.refused(0)?.pasteOpen]).toEqual([true, false]);
});
