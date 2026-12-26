import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { controlSocketPath } from "../control-socket-path.ts";

/**
 * A fresh state folder whose control socket path is exactly `length` characters long, for boundary tests at the
 * system's socket limit. The caller removes the folder under `rmSync(join(tmpdir(), ...))` or its base.
 */
export function stateDirWithSocketLength(length: number): { readonly dir: string; readonly base: string } {
  const base = mkdtempSync(join(tmpdir(), "sp-"));
  const need = length - controlSocketPath(base).length;
  if (need < 0) throw new Error(`the temporary folder is too long for a ${length}-character socket path: ${base}`);
  const dir = need === 0 ? base : join(base, "a".repeat(need - 1));
  return { dir, base };
}
