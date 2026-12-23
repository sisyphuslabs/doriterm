/** The faults of the Mac part of the proof of #5093, and what each case has to start without. */
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const SHIPIT = join(homedir(), "Library", "Caches", "dev.omo.doriface.ShipIt");
/** Squirrel unpacks an update in this folder; without the right to write there its fetch fails. */
export const breakSquirrel = (folder = SHIPIT): void => {
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  chmodSync(folder, 0o500);
};
export const repairSquirrel = (folder = SHIPIT): void => {
  if (existsSync(folder)) chmodSync(folder, 0o700);
};

export const READ_ONLY = "/Volumes/ProofReadOnly";
export function mountReadOnly(folder: string, image: string): void {
  rmSync(image, { force: true });
  execFileSync("hdiutil", [
    "create",
    "-quiet",
    "-srcfolder",
    folder,
    "-volname",
    "ProofReadOnly",
    "-format",
    "UDRO",
    image,
  ]);
  execFileSync("hdiutil", ["attach", "-quiet", "-nobrowse", image]);
}
export const unmount = (): boolean => spawnSync("hdiutil", ["detach", "-force", READ_ONLY]).status === 0;

/** Chromium's key for this app. macOS asks before an app with another signature may read it, and nobody answers here. */
export const KEYCHAIN_ENTRY = "Doriterm Safe Storage";
export function forgetKey(): void {
  for (let i = 0; i < 5; i++) {
    const found = spawnSync("security", ["delete-generic-password", "-s", KEYCHAIN_ENTRY], { timeout: 10_000 });
    if (found.signal !== null) throw new Error("MISSED: deleting the keychain entry did not end");
    if (found.status !== 0) return;
  }
}
/** A password window that stands on the screen: it would hold the app, and the case would prove nothing. */
export const passwordWindow = (): boolean => spawnSync("pgrep", ["-x", "SecurityAgent"]).status === 0;
