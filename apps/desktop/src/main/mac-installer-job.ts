import { execFile } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import type { Log } from "./window-state.ts";

/** What launchctl print answers for a job launchd does not know. */
const NO_SUCH_JOB = 113;
const LOOK_MS = 100;
const LOOKS = 50;

/** Where Squirrel.Mac writes down the update its installer has to install. */
export const shipItState = (caches: string, bundleId: string): string =>
  join(caches, `${bundleId}.ShipIt`, "ShipItState.plist");

export interface InstallerJobOptions {
  readonly bundleId: string;
  readonly caches: string;
  readonly log: Log;
  readonly uid?: number;
  /** Runs a program and answers its exit code, or undefined when it could not run. */
  readonly run?: (program: string, args: readonly string[]) => Promise<number | undefined>;
  readonly sleep?: (ms: number) => Promise<void>;
}

const exitCode = (program: string, args: readonly string[]): Promise<number | undefined> =>
  new Promise((resolve) => {
    const child = execFile(program, args, (error) => resolve(error === null ? 0 : (child.exitCode ?? undefined)));
  });

/**
 * Takes Squirrel.Mac's installer off launchd's list, for an app its installation has taken away. launchd starts it again
 * whenever it did not end well, at once when its program is back; and before anything else it puts back what it had moved,
 * which on another disk first removes the app that is there, though it runs (#5266). What it remembers goes with it, or the
 * next update's installer would do the same. That update is found and fetched again by the app's own check.
 */
export async function dismissInstaller({
  bundleId,
  caches,
  log,
  uid = process.getuid?.() ?? 0,
  run = exitCode,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}: InstallerJobOptions): Promise<void> {
  const label = `${bundleId}.ShipIt`;
  const job = `gui/${uid}/${label}`;
  await run("/bin/launchctl", ["bootout", job]);
  for (let look = 0; look < LOOKS; look++) {
    // oxlint-disable-next-line no-await-in-loop -- launchd answers before the installer has ended
    if ((await run("/bin/launchctl", ["print", job])) === NO_SUCH_JOB) {
      // The bundle it had moved, and its count of tries: after three it would give the next update up.
      for (const key of ["SQRLInstallerOwnedBundle", "SQRLShipItInstallationAttempts"])
        // oxlint-disable-next-line no-await-in-loop -- the last steps, one file of settings
        await run("/usr/bin/defaults", ["-currentHost", "delete", label, key]);
      rmSync(shipItState(caches, bundleId), { force: true });
      return;
    }
    // oxlint-disable-next-line no-await-in-loop -- as above
    await sleep(LOOK_MS);
  }
  log(`previous version: ${job} could not be taken away, so Squirrel's installer may come back`);
}
