import type { DesktopPlatform } from "../shared/bridge.ts";

/** Chromium's feature that lets an idle 2D canvas give back the spare resources it keeps after drawing stops. */
const CANVAS_RECLAIM_FEATURE = "Canvas2DReclaimUnusedResources";

/** Electron's `app.commandLine` as far as the launch's switch setup reads and writes it. */
export interface LaunchCommandLine {
  hasSwitch(name: string): boolean;
  appendSwitch(name: string, value?: string): void;
}

/**
 * Adds the launch's Chromium switches; main runs it before the app is ready, while Chromium still reads them. On macOS
 * the terminal canvases keep spare IOSurfaces after output stops, so the app turns the feature on there. A launcher that
 * passed its own `--enable-features` or `--disable-features` list keeps exactly that list: appending would change what
 * it asked for.
 */
export function setLaunchSwitches(commandLine: LaunchCommandLine, platform: DesktopPlatform): void {
  if (platform !== "darwin") return;
  if (commandLine.hasSwitch("enable-features") || commandLine.hasSwitch("disable-features")) return;
  commandLine.appendSwitch("enable-features", CANVAS_RECLAIM_FEATURE);
}
