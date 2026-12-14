import { describe, expect, test } from "bun:test";
import { displayModeOf, startStateOf } from "./launch-facts.ts";

describe("launch facts", () => {
  test("storage_cleared only when the mark that outlives a wipe says so; no mark read says nothing", () => {
    expect(startStateOf(true, undefined)).toBe("configured");
    expect(startStateOf(false, "cleared")).toBe("storage_cleared");
    expect(startStateOf(false, "not_cleared")).toBe("fresh");
    expect(startStateOf(false, undefined)).toBeUndefined();
  });

  test("the shell decides the display mode before an installed web app does", () => {
    expect(displayModeOf({ desktop: true, native: false, installed: true })).toBe("desktop_shell");
    expect(displayModeOf({ desktop: false, native: true, installed: true })).toBe("native_shell");
    expect(displayModeOf({ desktop: false, native: false, installed: true })).toBe("installed_app");
    expect(displayModeOf({ desktop: false, native: false, installed: false })).toBe("browser_tab");
  });
});
