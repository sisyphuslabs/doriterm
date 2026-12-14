import { describe, expect, test } from "bun:test";
import {
  activePaletteKey,
  activeThemeId,
  type Appearance,
  DEFAULT_APPEARANCE,
  parseAppearance,
  terminalThemeId,
} from "./stored.ts";

describe("parseAppearance", () => {
  test("a stored mode and picks come back as stored", () => {
    const stored: Appearance = {
      mode: "light",
      dark: "dracula",
      light: "solarized-light",
      terminal: "app",
      density: "compact",
      showWordmark: false,
      motion: "snappy",
      custom: [],
    };
    expect(parseAppearance(stored)).toEqual(stored);
  });

  test("an animation style that was never stored, or is not one of the three, is Natural", () => {
    for (const motion of [undefined, "bouncy", 3]) expect(parseAppearance({ motion }).motion).toBe("natural");
    for (const motion of ["snappy", "natural", "off"] as const) expect(parseAppearance({ motion }).motion).toBe(motion);
  });

  test.each([
    [{ theme: "system" }, { mode: "system", dark: "nord", light: "nord-light" }],
    [{ theme: "graphite" }, { mode: "dark", dark: "graphite", light: "nord-light" }],
    [{ theme: "paper" }, { mode: "light", dark: "nord", light: "paper" }],
    [{ theme: "gone" }, { mode: "dark", dark: "nord", light: "nord-light" }],
  ] as const)("the one-theme form %j becomes a mode and a pick", (stored, expected) => {
    expect(parseAppearance({ ...stored, custom: [] })).toEqual({
      ...expected,
      terminal: "app",
      density: "comfortable",
      showWordmark: true,
      motion: "natural",
      custom: [],
    });
  });

  test("a pick of the wrong kind or an unknown id falls back to the default for that kind", () => {
    expect(parseAppearance({ mode: "dark", dark: "day", light: "nope", custom: [] })).toEqual({
      ...DEFAULT_APPEARANCE,
      mode: "dark",
      terminal: "app",
    });
  });

  test.each(["compact", "comfortable", "spacious"] as const)("density %s is kept", (density) => {
    expect(parseAppearance({ density, custom: [] }).density).toBe(density);
  });

  test("an unknown density is comfortable", () => {
    expect(parseAppearance({ density: "tight", custom: [] }).density).toBe("comfortable");
  });

  test("showWordmark defaults to true and only explicit false hides it (#2967)", () => {
    expect(DEFAULT_APPEARANCE.showWordmark).toBe(true);
    expect(
      parseAppearance({ mode: "dark", dark: "night", light: "day", density: "comfortable", custom: [] }).showWordmark,
    ).toBe(true);
    expect(parseAppearance({ showWordmark: true }).showWordmark).toBe(true);
    expect(parseAppearance({ showWordmark: false }).showWordmark).toBe(false);
    for (const invalid of ["false", 0, null, "", {}]) {
      expect(parseAppearance({ showWordmark: invalid }).showWordmark).toBe(true);
    }
  });

  test("anything that is not an object is the default", () => {
    expect(parseAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(parseAppearance("night")).toEqual(DEFAULT_APPEARANCE);
  });

  test("a fresh profile opens in Nord, even on a light device (#1403, #3121)", () => {
    expect(DEFAULT_APPEARANCE.mode).toBe("dark");
    // The default is a setting value, not a rule: a light device does not move it, and Light stays one pick away.
    expect(activeThemeId(DEFAULT_APPEARANCE, false)).toBe("nord");
    expect(activeThemeId({ ...DEFAULT_APPEARANCE, mode: "light" }, true)).toBe("nord-light");
  });

  test("nothing stored gives Nord picks with the terminal kept dark (#3121)", () => {
    const fresh = parseAppearance(null);
    expect([fresh.dark, fresh.light, fresh.terminal]).toEqual(["nord", "nord-light", "dark"]);
  });

  test("an appearance stored before the terminal setting keeps its picks and its terminal on the app (#3121)", () => {
    const stored = { mode: "light", dark: "night", light: "day", density: "comfortable", custom: [] };
    const parsed = parseAppearance(stored);
    expect([parsed.mode, parsed.dark, parsed.light, parsed.terminal]).toEqual(["light", "night", "day", "app"]);
    expect(terminalThemeId(parsed, false)).toBe("day");
  });

  test.each(["dark", "app"] as const)("a stored terminal %s is kept", (terminal) => {
    expect(parseAppearance({ terminal, custom: [] }).terminal).toBe(terminal);
  });

  test("an unknown terminal value keeps the terminal on the app", () => {
    expect(parseAppearance({ terminal: "light", custom: [] }).terminal).toBe("app");
  });
});

describe("terminalThemeId", () => {
  const appearance = { ...DEFAULT_APPEARANCE, dark: "nord", light: "tomorrow" };
  test.each([
    ["dark", "light", true, "nord"],
    ["dark", "light", false, "nord"],
    ["dark", "system", false, "nord"],
    ["app", "light", true, "tomorrow"],
    ["app", "system", false, "tomorrow"],
    ["app", "system", true, "nord"],
  ] as const)("terminal %s with the app %s (system dark=%p) draws %s", (terminal, mode, systemDark, id) => {
    expect(terminalThemeId({ ...appearance, terminal, mode }, systemDark)).toBe(id);
  });
});

describe("activeThemeId", () => {
  const appearance = { ...DEFAULT_APPEARANCE, dark: "nord", light: "tomorrow" };
  test.each([
    ["system", true, "nord"],
    ["system", false, "tomorrow"],
    ["dark", false, "nord"],
    ["light", true, "tomorrow"],
  ] as const)("%s with the system dark=%p shows %s", (mode, systemDark, id) => {
    expect(activeThemeId({ ...appearance, mode }, systemDark)).toBe(id);
  });
});

function customThemeFile(background: string, red: string) {
  return {
    background,
    foreground: "#e8e6df",
    selection: "#334455",
    cursor: "#ffffff",
    ansi: [
      "#111111",
      red,
      "#22aa44",
      "#ccaa22",
      "#3366cc",
      "#aa44cc",
      "#22aaaa",
      "#cccccc",
      "#555555",
      "#ff5566",
      "#44cc66",
      "#eecc44",
      "#5588ee",
      "#cc66ee",
      "#44cccc",
      "#ffffff",
    ],
  };
}

describe("activePaletteKey", () => {
  test("changes on same-kind theme switch and ignores density or inactive-kind edits", () => {
    const base: Appearance = { ...DEFAULT_APPEARANCE, mode: "dark", dark: "night", light: "day", terminal: "app" };
    const key = activePaletteKey(base, true);
    expect(activePaletteKey({ ...base, density: "compact" }, true)).toBe(key);
    expect(activePaletteKey({ ...base, light: "paper" }, true)).toBe(key);
    expect(activePaletteKey({ ...base, mode: "system", light: "paper" }, true)).toBe(key);
    expect(activePaletteKey({ ...base, dark: "dracula" }, true)).not.toBe(key);
    expect(activePaletteKey({ ...base, mode: "light" }, true)).not.toBe(key);
  });

  test("a terminal kept dark keeps its key when the app turns light", () => {
    const base: Appearance = { ...DEFAULT_APPEARANCE, mode: "dark", terminal: "dark" };
    expect(activePaletteKey({ ...base, mode: "light" }, true)).toBe(activePaletteKey(base, true));
  });

  test("changes when the active custom theme's terminal colours change under the same id", () => {
    const first = { id: "custom:mine", name: "mine", file: customThemeFile("#101820", "#dd3344") };
    const updated = { id: "custom:mine", name: "mine", file: customThemeFile("#181020", "#ee7722") };
    const other = { id: "custom:other", name: "other", file: customThemeFile("#202020", "#cc2222") };
    const base: Appearance = { ...DEFAULT_APPEARANCE, mode: "dark", dark: first.id, custom: [first] };
    const key = activePaletteKey(base, true);

    expect(activePaletteKey({ ...base, density: "spacious" }, true)).toBe(key);
    expect(activePaletteKey({ ...base, custom: [first, other] }, true)).toBe(key);
    expect(activePaletteKey({ ...base, custom: [updated] }, true)).not.toBe(key);
  });

  test("ignores an unparseable custom entry", () => {
    const broken = { id: "night", name: "night", file: { background: "not-a-hex" } };
    const base: Appearance = { ...DEFAULT_APPEARANCE, mode: "dark", dark: "night", custom: [broken] };
    expect(activePaletteKey(base, true)).toBe("night");
  });
});
