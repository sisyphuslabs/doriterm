import { existsSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createPrivateBytes, ensureStateDir } from "../state/files.ts";
import { AUDIT_DIR, AUDIT_FILE } from "./audit-log.ts";

/** The folder in the audit log's own that holds the copy. */
export const AUDIT_COPY = "at-first-start";

/**
 * Copies the audit log as it stands, every kept file of it, once in this state folder's life: the log goes on and drops
 * its oldest calls in time, the copy keeps them. Called before the host writes its first call. A host with no log yet
 * keeps an empty copy, which says so. A copy that fails is told and tried again at the next start.
 */
export function copyAuditLogOnce(stateDir: string, log: (line: string) => void): void {
  const from = join(stateDir, AUDIT_DIR);
  const copy = join(from, AUDIT_COPY);
  if (existsSync(copy)) return;
  const partial = `${copy}.partial`;
  try {
    ensureStateDir(from);
    rmSync(partial, { recursive: true, force: true });
    ensureStateDir(partial);
    for (const name of readdirSync(from))
      if (name === AUDIT_FILE || name.startsWith(`${AUDIT_FILE}.`))
        createPrivateBytes(join(partial, name), readFileSync(join(from, name)));
    renameSync(partial, copy);
  } catch (error) {
    const code = error instanceof Error && "code" in error ? String(error.code) : "error";
    log(`audit: cannot keep a copy of the log (${code})`);
  }
}
