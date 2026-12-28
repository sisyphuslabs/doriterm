import { mkdirSync } from "node:fs";
import { join } from "node:path";

/**
 * A HOME and XDG config, data and cache dirs of a core's own under its run root. A core, the programs it runs and every
 * `hc exec` inherit them, so nothing a spec writes under `~` reaches the account running the e2e (#3220). omo's agent
 * directory is named too, since a run started inside omo inherits the account's; it is not made, as omo is not set up.
 */
export function scratchHome(
  root: string,
): Readonly<Record<"HOME" | "XDG_CONFIG_HOME" | "XDG_DATA_HOME" | "XDG_CACHE_HOME" | "OMO_CODING_AGENT_DIR", string>> {
  const dirs = {
    HOME: join(root, "home"),
    XDG_CONFIG_HOME: join(root, "config"),
    XDG_DATA_HOME: join(root, "data"),
    XDG_CACHE_HOME: join(root, "cache"),
  };
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true });
  return { ...dirs, OMO_CODING_AGENT_DIR: join(dirs.HOME, ".omo", "agent") };
}
