import { statSync } from "node:fs";

/**
 * A private state file or folder this host will not trust, on any platform: its message names the file and the fix.
 * It is no refused command line, so the CLI prints only the message, never the usage.
 */
export class PrivateStateRefused extends Error {
  override readonly name = "PrivateStateRefused";
}

/**
 * Refuses a key file that group or others can read, rather than tightening it: its keys may already have been copied, and
 * only the operator can decide whether to keep them. POSIX mode bits only: on Windows `readJson` has already checked
 * the file's ACL on the handle it read (#406).
 */
export function refuseIfShared(path: string, fix: string): void {
  const mode = process.platform === "win32" ? 0 : statSync(path).mode & 0o777;
  if ((mode & 0o077) !== 0) {
    throw new PrivateStateRefused(
      `${path} is readable by other users (mode ${mode.toString(8)}): chmod 600 it, or ${fix}`,
    );
  }
}

/** Distinct from 2 (a command line the CLI does not accept) and the startup codes; 1 is a failed command. */
export const PRIVATE_STATE_REFUSED_EXIT_CODE = 1;
