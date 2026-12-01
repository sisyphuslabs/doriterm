import { describe, expect, test } from "bun:test";
import { readCodexPrompt } from "./approval-codex.ts";
import { CODEX_PROMPT_SCREEN } from "./testing/approval-screens.ts";

// #3194: the card offers every row of Codex's dialog or none. A row whose end (its key) is not on screen cannot be
// answered from the card, so a screen with one reads no card, never a card missing that row.
const LONG_ROW = "  2. Yes, and don't ask again for commands that start with `touch probe-a.txt` (p)";
const lines = CODEX_PROMPT_SCREEN.split("\n");
const at = lines.indexOf(LONG_ROW);

const withRow = (...replacement: string[]): string[] => [...lines.slice(0, at), ...replacement, ...lines.slice(at + 1)];

describe("a Codex permission row the screen does not show whole (#3194)", () => {
  test("the recorded screen has the long row", () => {
    expect(at).toBeGreaterThan(0);
  });

  test("a row cut before its key reads no card", () => {
    expect(readCodexPrompt(withRow(LONG_ROW.slice(0, 50)))).toBeUndefined();
  });

  test("a row wrapped onto the next line, as Codex draws it in a narrow terminal, reads whole with its key", () => {
    const wrapped = withRow(
      "  2. Yes, and don't ask again for commands that start with",
      "     `touch probe-a.txt` (p)",
    );
    const prompt = readCodexPrompt(wrapped);
    expect(prompt?.options.map((option) => [option.id, option.keys[0]])).toEqual([
      ["1", "y"],
      ["2", "p"],
      ["3", "esc"],
    ]);
    expect(prompt?.options[1]?.label).toBe("Yes, and don't ask again for commands that start with `touch probe-a.txt`");
  });
});
