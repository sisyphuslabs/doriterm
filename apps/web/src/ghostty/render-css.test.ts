import { describe, expect, test } from "bun:test";
import { AA_TEXT, contrast, parseRgb } from "@doriface/ui";
import { terminalCss } from "./render-css.ts";

describe("terminalCss font families", () => {
  test("escapes quotes and backslashes in family names", () => {
    const css = terminalCss(new Map([["font-family", ['Odd "Name" \\']]]));
    expect(css).toContain('--term-font-family: "Odd \\"Name\\" \\\\", var(--font-term);');
  });

  test("a style family falls back to the configured base family", () => {
    const css = terminalCss(new Map([["font-family-bold", ["Bold Face"]]]));
    expect(css).toContain('font-family: "Bold Face", var(--term-font-family);');
  });

  test("Ghostty-quoted families are names, and fallback order is preserved (#387)", () => {
    const css = terminalCss(
      new Map([
        ["font-family", ["'GeistMono Nerd Font Mono'", '"IBM Plex Sans KR"']],
        ["font-family-bold", ["'Bold Face'"]],
      ]),
    );
    expect(css).toContain('--term-font-family: "GeistMono Nerd Font Mono", "IBM Plex Sans KR", var(--font-term);');
    expect(css).toContain('font-family: "Bold Face", var(--term-font-family);');
  });
});

describe("terminalCss theme", () => {
  test("a theme from Appearance draws the terminal in its colours (#512)", () => {
    const css = terminalCss(new Map([["theme", ["Dracula"]]])).toLowerCase();
    expect(css).toContain("--term-bg: #282a36");
    expect(css).toContain("--term-fg: #f8f8f2");
  });
});

describe("terminalCss right-edge clearance and cell-width probe (#3594)", () => {
  test("default padding reserves at least 8px on the right so narrow panes clear the border and scrollbar", () => {
    const css = terminalCss(new Map());
    expect(css).toContain("padding: 2px 8px 2px 2px;");
  });

  test("explicit window-padding-x larger than 8px is preserved on the right", () => {
    const css = terminalCss(new Map([["window-padding-x", ["4,12"]]]));
    expect(css).toContain("padding: 2px 12px 2px 4px;");
  });

  test("adjust-cell-width applies letter-spacing to .term-size-probe alongside .term-row so wterm refits", () => {
    const css = terminalCss(new Map([["adjust-cell-width", ["1"]]]));
    expect(css).toContain(".term-size-probe");
    expect(css).toContain("letter-spacing: calc(var(--term-native-spacing, 0px) + 1px);");
  });
});

describe("terminalCss selection contrast", () => {
  test("raises a custom selection foreground to readable contrast", () => {
    const css = terminalCss(
      new Map([
        ["selection-background", ["243a48"]],
        ["selection-foreground", ["243a48"]],
      ]),
    );
    const background = css.match(/--term-selection-bg:\s*(#[0-9a-f]+);/)?.[1];
    const foreground = css.match(/--term-selection-fg:\s*(#[0-9a-f]+);/)?.[1];
    expect(background).toBe("#243a48");
    expect(foreground).toBeDefined();
    expect(contrast(parseRgb(foreground ?? "") ?? 0, parseRgb(background ?? "") ?? 0)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  test("keeps custom-background selections readable without an explicit foreground", () => {
    const css = terminalCss(
      new Map([
        ["theme", ["Night"]],
        ["selection-background", ["243a48"]],
      ]),
    );
    const background = css.match(/--term-selection-bg:\s*(#[0-9a-f]+);/)?.[1];
    const foreground = css.match(/--term-selection-fg:\s*(#[0-9a-f]+);/)?.[1];
    expect(background).toBe("#243a48");
    expect(foreground).toBeDefined();
    expect(contrast(parseRgb(foreground ?? "") ?? 0, parseRgb(background ?? "") ?? 0)).toBeGreaterThanOrEqual(AA_TEXT);
  });
});
