import { describe, expect, test } from "bun:test";
import { MICA_MIN_BUILD, windowMaterial } from "../src/config/window-material.ts";
import { DEFAULT_WINDOW_SIZE, secureWebPreferences, windowOptions } from "../src/config/window.ts";

const plain = { reduceTransparency: false, forcedColors: false };

describe("window material (U7)", () => {
  test("macOS gets sidebar vibrancy, Windows 11 22H2 and later Mica, and everything else the solid background", () => {
    expect(windowMaterial({ platform: "darwin", release: "25.1.0", ...plain })).toEqual({ vibrancy: "sidebar" });
    for (const release of [`10.0.${MICA_MIN_BUILD}`, "10.0.26100"]) {
      expect(windowMaterial({ platform: "win32", release, ...plain })).toEqual({ backgroundMaterial: "mica" });
    }
    // Windows 10 and Windows 11 21H2 draw no system backdrop: they keep the solid launch background.
    for (const release of ["10.0.19045", "10.0.22000", `10.0.${MICA_MIN_BUILD - 1}`, "6.3.9600", "", "10.0", "x.y.z"]) {
      expect({ release, material: windowMaterial({ platform: "win32", release, ...plain }) }).toEqual({
        release,
        material: undefined,
      });
    }
    expect(windowMaterial({ platform: "linux", release: "6.8.0", ...plain })).toBeUndefined();
  });

  test("reduce transparency and Windows high contrast keep the solid background", () => {
    for (const [platform, release] of [
      ["darwin", "25.1.0"],
      ["win32", "10.0.26100"],
    ] as const) {
      expect(windowMaterial({ platform, release, reduceTransparency: true, forcedColors: false })).toBeUndefined();
      expect(windowMaterial({ platform, release, reduceTransparency: false, forcedColors: true })).toBeUndefined();
    }
  });

  test("a window with a material is see-through until the page paints; without one it keeps its launch background", () => {
    const prefs = secureWebPreferences("/p", "0.0.0");
    const look = { background: "#131518", placement: DEFAULT_WINDOW_SIZE };
    const mac = windowOptions("darwin", prefs, look, { vibrancy: "sidebar" });
    expect(mac).toMatchObject({ vibrancy: "sidebar", visualEffectState: "followWindow", backgroundColor: "#00000000" });
    expect(mac.titleBarStyle).toBe("hiddenInset");
    const win = windowOptions("win32", prefs, look, { backgroundMaterial: "mica" });
    expect(win).toMatchObject({ backgroundMaterial: "mica", backgroundColor: "#00000000" });
    expect(win.vibrancy).toBeUndefined();
    for (const platform of ["darwin", "win32", "linux"] as const) {
      const solid = windowOptions(platform, prefs, look);
      expect(solid.backgroundColor).toBe("#131518");
      expect(solid.vibrancy).toBeUndefined();
      expect(solid.backgroundMaterial).toBeUndefined();
    }
  });
});
