import { describe, expect, test } from "bun:test";
import { parseAnsi } from "./ansi.ts";

const ESC = "\u001b";

describe("parseAnsi", () => {
  test("plain text is one run with no style", () => {
    expect(parseAnsi("hello")).toEqual([{ text: "hello", style: {} }]);
  });

  test("a color holds until it is reset", () => {
    const runs = parseAnsi(`a${ESC}[31mred${ESC}[0mb`);
    expect(runs.map((run) => run.text)).toEqual(["a", "red", "b"]);
    expect(runs[1]?.style.fg).toBeDefined();
    expect(runs[2]?.style).toEqual({});
  });

  test("bold, italic and underline add up, and 22 takes bold and dim away", () => {
    const [run] = parseAnsi(`${ESC}[1;3;4mx`);
    expect(run?.style).toMatchObject({ bold: true, italic: true, underline: true });
    const [off] = parseAnsi(`${ESC}[1;2m${ESC}[22mx`);
    expect(off?.style).toMatchObject({ bold: false, dim: false });
  });

  test("256-color and truecolor parameters are read as colors", () => {
    expect(parseAnsi(`${ESC}[38;5;196mx`)[0]?.style.fg).toBe("rgb(255,0,0)");
    expect(parseAnsi(`${ESC}[48;2;1;2;3mx`)[0]?.style.bg).toBe("rgb(1,2,3)");
  });

  test("any other escape sequence is dropped and its text goes on", () => {
    expect(
      parseAnsi(`a${ESC}[2Kb${ESC}[1;1Hc`)
        .map((run) => run.text)
        .join(""),
    ).toBe("abc");
  });
});
