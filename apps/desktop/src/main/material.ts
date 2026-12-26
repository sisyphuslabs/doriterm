import { type BrowserWindow, nativeTheme } from "electron";
import { release } from "node:os";
import { type WindowMaterial, windowMaterial } from "../config/window-material.ts";
import type { DesktopPlatform } from "../shared/bridge.ts";
import { materialSheet } from "./material-sheet.ts";

/** The material this system draws behind a new window, read from the OS and its accessibility settings at creation. */
export const systemMaterial = (platform: DesktopPlatform): WindowMaterial | undefined =>
  windowMaterial({
    platform,
    release: release(),
    reduceTransparency: nativeTheme.prefersReducedTransparency,
    forcedColors: nativeTheme.inForcedColorsMode,
  });

/**
 * Lets the window's material through the workspace of every document the window loads, at `opacity`; the setter it
 * returns moves that opacity, in the page on screen and in every one loaded after it (materialSheet).
 */
export function applyWindowMaterial(window: BrowserWindow, opacity: number): (opacity: number) => void {
  const contents = window.webContents;
  return materialSheet(
    {
      insertCSS: (css) => contents.insertCSS(css),
      removeInsertedCSS: (key) => contents.removeInsertedCSS(key),
      onNavigated: (listener) => void contents.on("did-navigate", listener),
      onDomReady: (listener) => void contents.on("dom-ready", listener),
    },
    opacity,
  );
}
