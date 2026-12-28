import { expect, test } from "bun:test";
import { encodeInputMark, readInputMark } from "./input-mark.ts";

const MARK = {
  core: "00d1f2a3b4c5d6e7",
  n: 258,
  at: 1.5,
  paste: true,
  breaks: false,
  behindPaste: true,
  behindUpload: false,
};
/** Channel 7, kind 200, 21 bytes; the core, the number, the time and the flags as docs/transport.md lays them out. */
const BYTES = ["07000000c815000000", "e7d6c5b4a3f2d100", "02010000", "000000000000f83f", "05"].join("");

test("a mark is these bytes on the wire, and reads back", () => {
  const frame = encodeInputMark(7, { ...MARK, core: `${MARK.core}f8091a2b3c4d5e6f` });
  expect(Buffer.from(frame).toString("hex")).toBe(BYTES);
  expect(readInputMark(frame.subarray(9))).toEqual(MARK);
});

test("a longer mark of a later version reads the same, and one cut short does not read", () => {
  const payload = Buffer.from(BYTES, "hex").subarray(9);
  expect(readInputMark(Buffer.concat([payload, new Uint8Array(10)]))).toEqual(MARK);
  expect(readInputMark(payload.subarray(0, 20))).toBeUndefined();
});
