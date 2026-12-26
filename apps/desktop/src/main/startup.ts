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

/** What Chromium adds to the temporary folder for the lock's socket: `/scoped_dirXXXXXX/SingletonSocket`. */
const LOCK_SOCKET_BYTES = 33;
const LINUX_SOCKET_LIMIT = 107;

/**
 * Runs `lock` with `/tmp` as the temporary folder where the person's own has too long a path: on Linux Chromium keeps the
 * lock's socket there and ends the app when its path is longer than the system accepts (#3246). Everything after it, the
 * host this app starts included, has the person's folder.
 */
function withShortTemp<T>(platform: DesktopPlatform, lock: () => T): T {
  const own = process.env["TMPDIR"];
  if (platform !== "linux" || own === undefined || Buffer.byteLength(own) <= LINUX_SOCKET_LIMIT - LOCK_SOCKET_BYTES)
    return lock();
  process.env["TMPDIR"] = "/tmp";
  try {
    return lock();
  } finally {
    process.env["TMPDIR"] = own;
  }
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
  if (!withShortTemp(platform, () => app.requestSingleInstanceLock())) {
    app.quit();
    return undefined;
  }
  primary();
  return app.whenReady();
}
