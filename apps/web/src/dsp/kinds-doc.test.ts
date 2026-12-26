import { describe, expect, test } from "bun:test";
import { acceptedText, caretIn } from "./kinds-doc.tsx";

describe("acceptedText", () => {
  test("the text the doc already shows is no change", () => {
    expect(acceptedText("# Plan", "# Plan", null)).toBeNull();
  });

  test("the echo of the last change the doc sent is no change, even after more typing", () => {
    expect(acceptedText("# Plan more", "# Plan more still", "# Plan more")).toBeNull();
  });

  test("another text replaces what the doc shows", () => {
    expect(acceptedText("# Replaced", "# Plan more", "# Plan more")).toBe("# Replaced");
  });
});

describe("caretIn", () => {
  test("a click inside a rendered run lands at the same place in the source", () => {
    expect(caretIn("# Plan", "Plan", 2)).toBe(4);
  });

  test("a run the source does not hold, or a blank one, puts the caret at the end", () => {
    expect(caretIn("# Plan", "Missing", 1)).toBe(6);
    expect(caretIn("# Plan", "  ", 1)).toBe(6);
  });

  test("an offset past the run is held to its end", () => {
    expect(caretIn("# Plan", "Plan", 99)).toBe(6);
  });
});
