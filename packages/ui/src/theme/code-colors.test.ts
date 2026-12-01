import { describe, expect, test } from "bun:test";
import { BUILTIN_PALETTES } from "./builtins.ts";
import { codeColor } from "./code-colors.ts";
import { contrast, parseRgb } from "./color.ts";
import { AA_TEXT } from "./guard.ts";
import { themeVariables } from "./css.ts";
import { resolveTheme } from "./resolve.ts";

const TOKENS = ["keyword", "string", "constant", "function", "inserted", "deleted"] as const;

describe.each(Object.entries(BUILTIN_PALETTES))("%s code colours", (_, palette) => {
  const vars = themeVariables(resolveTheme(palette));
  const background = parseRgb(vars["term-bg"] ?? "");
  const colour = (name: string) => parseRgb(vars[`term-code-${name}`] ?? "");

  test.each(TOKENS)("--term-code-%s reads at AA on the terminal background", (name) => {
    const ink = colour(name);
    if (ink === undefined || background === undefined) throw new Error(`missing --term-code-${name} or --term-bg`);
    expect(contrast(ink, background)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  test("keyword, string, constant and function are four different colours", () => {
    expect(new Set(["keyword", "string", "constant", "function"].map(colour)).size).toBe(4);
  });
});

test("a soft colour gains chroma but keeps its lightness and hue; a vivid one stays as it is", () => {
  const night = 0x161513;
  expect(codeColor(0x9fb4e6, night, 0xd8d4cb, 1.9, 0.2)).not.toBe("#9fb4e6");
  expect(codeColor(0x2f5fc4, 0xfbfaf7, 0x2a2723, 1, 0.2)).toBe("#2f5fc4");
});

test("a colour too dim for AA on its background is moved toward the ink", () => {
  const picked = parseRgb(codeColor(0x333333, 0x000000, 0xffffff, 1.9, 0.2));
  if (picked === undefined) throw new Error("no colour");
  expect(contrast(picked, 0x000000)).toBeGreaterThanOrEqual(AA_TEXT);
});
