import { type Terminal, terminalSpaceName } from "@doriface/protocol";
import { homePath } from "../sessions/home-path.ts";
import { machineOf } from "./model.ts";

/**
 * Where a palette agent lives, for the line under the list (#1465): its place, the machine (this one named as the host)
 * and its space as the sidebar lists it (else the terminal's own label or folder), and the directory its foreground
 * program is in, else the terminal's.
 */
export function agentWhere(
  terminal: Terminal,
  host: string,
  listed: string | undefined,
): { readonly place: string; readonly directory: string } {
  const machine = machineOf(terminal.address) ?? host;
  return {
    place: `${machine} \u203a ${listed ?? terminalSpaceName(terminal)}`,
    // A home folder reads ~ as everywhere else in the app: the account name stays off the screen.
    directory: homePath(terminal.foreground?.cwd ?? terminal.cwd),
  };
}
