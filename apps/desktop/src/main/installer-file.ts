import { closeSync, openSync } from "node:fs";
import { messageOf } from "@doriface/protocol";

/**
 * Windows: throws when the downloaded installer cannot be opened, because it is gone, locked or not readable.
 * electron-updater quits the app before it hears that an installer did not start, so nobody could be told then.
 */
export function openInstaller(file: string): void {
  try {
    closeSync(openSync(file, "r"));
  } catch (error) {
    // Node ends its message with the path, which tells a person nothing.
    const reason = messageOf(error).split(", open ")[0];
    throw new Error(`Windows could not open the downloaded installer (${reason})`, { cause: error });
  }
}
