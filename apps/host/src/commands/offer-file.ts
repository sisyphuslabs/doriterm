import { closeSync, openSync, realpathSync, rmSync, writeSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { type PendingPairing, PairingStore } from "../state/pairing.ts";

/** `--auto` and `--out` go together: an offer that connects without asking is never shown in a terminal. */
export function requireAutoOut(auto: boolean, out: string | undefined): void {
  if (auto !== (out !== undefined)) throw new Error("--auto and --out <file> go together");
}

/** `path` with its folder's links followed; refused unless it is in the host's state dir, which no MCP session reads. */
export function inStateDir(stateDir: string, path: string): string {
  const state = realpathSync(stateDir);
  const folder = realpathSync(dirname(resolve(path)));
  if (folder !== state && !folder.startsWith(`${state}${sep}`))
    throw new Error(`the link goes into a new file in the host's state dir, ${stateDir}`);
  return join(folder, basename(path));
}

/**
 * Runs `open` and writes its text to a new file only this user can read, which the host deletes with the offer. The file is
 * in the host's state dir, which no MCP session reads, whatever its scopes; a file that is there already, or a link, is
 * refused, before anything opens.
 */
export async function intoOfferFile<T extends { readonly offer: PendingPairing; readonly text: string }>(
  stateDir: string,
  path: string,
  open: () => Promise<T>,
): Promise<T> {
  const target = inStateDir(stateDir, path);
  const file = openSync(target, "wx", 0o600);
  try {
    const opened = await open();
    writeSync(file, opened.text);
    new PairingStore(stateDir).keptIn(opened.offer, target);
    return opened;
  } catch (error) {
    rmSync(target, { force: true });
    throw error;
  } finally {
    closeSync(file);
  }
}
