import type { Foreground } from "./__generated__/hc-api.ts";

/**
 * The directory a terminal works in: its foreground program's, else the terminal's own. An empty foreground directory
 * counts as none, so the terminal's own shows.
 */
export function terminalDir(terminal: { readonly cwd: string; readonly foreground?: Foreground | null }): string {
  return terminal.foreground?.cwd || terminal.cwd;
}
