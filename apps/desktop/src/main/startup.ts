import { type LaunchCommandLine, setLaunchSwitches } from "../config/canvas-reclaim.ts";
import type { DesktopPlatform } from "../shared/bridge.ts";

/** Electron's `app` as far as the launch reads and writes it before the app is ready. */
export interface LaunchingApp {
  readonly commandLine: LaunchCommandLine;
  enableSandbox(): void;
  requestSingleInstanceLock(): boolean;
  quit(): void;
  whenReady(): Promise<void>;
}

/**
 * The launch up to readiness: the Chromium switches and the sandbox, which Chromium reads only before it is ready, then
 * the single-instance lock. The instance that holds the lock runs `primary` and gets the wait for readiness; a second
 * instance quits and gets undefined.
 */
export function launchUntilReady(
  app: LaunchingApp,
  platform: DesktopPlatform,
  primary: () => void,
): Promise<void> | undefined {
  setLaunchSwitches(app.commandLine, platform);
  app.enableSandbox();
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return undefined;
  }
  primary();
  return app.whenReady();
}
