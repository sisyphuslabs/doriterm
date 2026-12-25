import { describe, expect, test } from "bun:test";
import { APP_ORIGIN } from "../src/config/origin.ts";
import { DEFAULT_WINDOW_SIZE, secureWebPreferences, windowOptions } from "../src/config/window.ts";
import { materialCss, windowOpacity, WINDOW_OPACITY } from "../src/config/window-material.ts";
import { ipcHandlers, type IpcSender } from "../src/main/ipc-handlers.ts";
import { MATERIAL_ARG } from "../src/shared/bridge.ts";

const TINT = /color-mix\(in srgb, var\((--[\w-]+)\) (\d+)%, transparent\)/g;
const app: IpcSender = { senderFrame: { url: "app://doriface/settings" } };
const foreign: readonly IpcSender[] = [
  { senderFrame: { url: "https://example.com/" } },
  { senderFrame: { url: "app://other/" } },
  { senderFrame: null },
];

const unused = (): never => {
  throw new Error("the window opacity handler reached another dependency");
};

function handlersKeeping(kept: number[]) {
  return ipcHandlers({
    origin: APP_ORIGIN,
    setWindowOpacity: (opacity) => {
      kept.push(opacity);
    },
    startLocalHost: unused,
    startOwnHost: unused,
    admitThisApp: unused,
    restartLocalHost: unused,
    pairOffer: unused,
    pairedDevices: unused,
    revokeDevice: unused,
    mcp: unused,
    openExternal: unused,
    setWindowBackground: unused,
    closeWindow: unused,
    runInBackground: unused,
    setRunInBackground: unused,
    takePairingLink: unused,
    setMenuKeys: unused,
    chooseHc: unused,
    takeUpdate: unused,
    installUpdate: unused,
    installHc: unused,
    noticesSupported: unused,
    noticePermission: unused,
    showNotice: unused,
    setDirectTarget: unused,
    forwardDirect: unused,
    cancelDirectForward: unused,
    takeGesture: unused,
    readClipboard: unused,
  });
}

describe("window opacity over the material (#3459 U7)", () => {
  test("the default is fully opaque when the user has not chosen a value", () => {
    expect(WINDOW_OPACITY.default).toBe(100);
  });

  test("at full opacity there is no sheet, so the workspace keeps its own surfaces (#4628)", () => {
    expect(materialCss(WINDOW_OPACITY.max)).toBe("");
    expect(materialCss(WINDOW_OPACITY.max - 1)).not.toBe("");
  });

  test("each region of the workspace is tinted once, with its own colour, at the one opacity Settings set", () => {
    const tints = [...materialCss(37).matchAll(TINT)].map(([, colour, percent]) => `${colour} ${percent}%`);
    expect(tints.toSorted()).toEqual(["--chrome 37%", "--sidebar 37%", "--term-bg 37%"]);
  });

  test("only the shell turns see-through: the sidebar takes its own colour, the content column and the terminals add no tint, and the GPU frame leaves the material visible", () => {
    const css = materialCss(37);
    expect(css).toContain("html:has([data-window-backdrop]) { background: transparent; }");
    expect(css).toContain("[data-window-backdrop] { background-color: transparent; }");
    expect(css).toContain(
      "[data-window-material] { background-color: color-mix(in srgb, var(--sidebar) 37%, transparent); }",
    );
    // A bare html or body rule would clear every page (Settings, sign-in), leaving them on the raw material.
    expect(css).not.toMatch(/(^|[\s,}])(html|body)\s*[{,]/);
    expect(css).toContain("[data-window-content] { background-color: transparent; }");
    expect(css).toMatch(/\[data-terminal-pane\][^{]*\{ background-color: transparent; \}/);
    expect(css).toContain("[data-window-backdrop] { --term-bg-alpha: 0; }");
  });

  test("only a whole percent from 20 to 100 is an opacity", () => {
    expect([20, 72, 100].map(windowOpacity)).toEqual([20, 72, 100]);
    const taken = [19, 101, 50.5, Number.NaN, "72", null, undefined].map(windowOpacity);
    expect(taken.filter((opacity) => opacity !== undefined)).toEqual([]);
  });

  test("only a window drawn over a material lets its page set the workspace's opacity", () => {
    const prefs = secureWebPreferences("/p", "0.0.0");
    const look = { background: "#131518", placement: DEFAULT_WINDOW_SIZE };
    const mac = windowOptions("darwin", prefs, look, { vibrancy: "sidebar" });
    const win = windowOptions("win32", prefs, look, { backgroundMaterial: "mica" });
    expect(mac.webPreferences?.additionalArguments).toContain(MATERIAL_ARG);
    expect(win.webPreferences?.additionalArguments).toContain(MATERIAL_ARG);
    for (const platform of ["darwin", "win32", "linux"] as const) {
      expect(windowOptions(platform, prefs, look).webPreferences?.additionalArguments).not.toContain(MATERIAL_ARG);
    }
  });

  test("the app's own frame sets a whole percent in bounds, and nothing else reaches the window", async () => {
    const kept: number[] = [];
    const handlers = handlersKeeping(kept);
    expect(await handlers.setWindowOpacity(app, 40)).toBe(true);
    const refused = await Promise.all(
      [19, 101, 40.5, "40", undefined].map((candidate) => handlers.setWindowOpacity(app, candidate)),
    );
    expect(refused).toEqual([false, false, false, false, false]);
    expect(kept).toEqual([40]);
  });

  test("another frame cannot set the opacity", async () => {
    const kept: number[] = [];
    const handlers = handlersKeeping(kept);
    await Promise.all(
      foreign.map((event) => expect(handlers.setWindowOpacity(event, 40)).rejects.toThrow("refused IPC")),
    );
    expect(kept).toEqual([]);
  });
});
