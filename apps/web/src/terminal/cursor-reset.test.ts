import { describe, expect, test } from "bun:test";
import { CursorResets } from "./cursor-reset.ts";

const SHAPE = "\u001b[1 q";
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const insert = (scanner: CursorResets, text: string) =>
  decoder.decode(scanner.insert(encoder.encode(text), () => encoder.encode(SHAPE)));
const once = (text: string) => insert(new CursorResets(), text);

describe("CursorResets", () => {
  test.each([
    ["\u001b[ q", `\u001b[ q${SHAPE}`],
    ["\u001b[0 q", `\u001b[0 q${SHAPE}`],
    ["prompt$ \u001b[0 q", `prompt$ \u001b[0 q${SHAPE}`],
    ["\u0018\u001b[!p\u001b[?2026l", `\u0018\u001b[!p${SHAPE}\u001b[?2026l`],
    ["\u001bc", `\u001bc${SHAPE}`],
    ["\u001b[5 q", "\u001b[5 q"],
    ["\u001b[q", "\u001b[q"],
    ["plain text q", "plain text q"],
  ])("%j -> %j", (text, expected) => expect(once(text)).toBe(expected));

  test("a program's shape after a reset in the same chunk follows the default, so it wins", () => {
    expect(once("\u001b[!p\u001b[5 q")).toBe(`\u001b[!p${SHAPE}\u001b[5 q`);
    expect(once("\u001b[5 q\u001b[!p")).toBe(`\u001b[5 q\u001b[!p${SHAPE}`);
  });

  test("the default goes right after the reset, not at the end of a chunk that stops inside an image", () => {
    const repaint = "\u0018\u001b[!p\u001b[H\u001b[2Jprompt$ ";
    const image = "\u001b]1337;File=inline=1:iVBORw0KGgoAAAANSUhEUgAA";
    expect(once(repaint + image)).toBe(`\u0018\u001b[!p${SHAPE}\u001b[H\u001b[2Jprompt$ ${image}`);
    const kitty = "\u001b_Ga=T,f=100;iVBORw0KGgoAAAANSUhEUgAA";
    expect(once(repaint + kitty).endsWith(kitty)).toBe(true);
  });

  test("a reset split across chunks gets the default where it completes", () => {
    const scanner = new CursorResets();
    expect(insert(scanner, "text \u001b[")).toBe("text \u001b[");
    expect(insert(scanner, "0 q more")).toBe(`0 q${SHAPE} more`);
    expect(insert(scanner, "plain")).toBe("plain");
  });

  test("the shape is asked only when a reset completes, so it is the configured one by then (#4584)", () => {
    const scanner = new CursorResets();
    let shape = SHAPE;
    let asked = 0;
    const chunk = (text: string): string =>
      decoder.decode(
        scanner.insert(encoder.encode(text), () => {
          asked += 1;
          return encoder.encode(shape);
        }),
      );
    expect(chunk("\u001b[32mplain\u001b[0m \u001b[")).toBe("\u001b[32mplain\u001b[0m \u001b[");
    expect(asked).toBe(0);
    shape = "\u001b[5 q";
    expect(chunk("!p")).toBe("!p\u001b[5 q");
    expect(asked).toBe(1);
  });
});
