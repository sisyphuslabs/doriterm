import { expect, test } from "bun:test";
import { lineBegunAfter, runsLine } from "./line-begun.ts";

const kitty = (rest: string): string => `\u001b[13${rest}u`;

test("Enter runs a line in either encoding, with Caps Lock or Num Lock on too, and leaves none half-typed (#5539)", () => {
  for (const enter of [
    "\r",
    "\n",
    kitty(""),
    kitty(";1"),
    kitty(";1:1"),
    kitty(";65"),
    kitty(";129"),
    kitty(";193:2"),
  ]) {
    expect([enter, runsLine(enter), runsLine(`ls${enter}`)]).toEqual([enter, true, true]);
    expect([enter, lineBegunAfter(enter, true)]).toEqual([enter, false]);
  }
});

test("Enter with Ctrl, Shift or Alt, its release, and Ctrl+C run no line", () => {
  for (const other of [kitty(";5"), kitty(";2"), kitty(";3"), kitty(";1:3"), kitty(";65:3"), "\u0003", "ls"])
    expect([other, runsLine(other)]).toEqual([other, false]);
});
