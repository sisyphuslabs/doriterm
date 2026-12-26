import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { HostContext } from "./host-command.ts";

/** Where the two installers of docs/install.md write the host's service; Windows has none. */
function serviceFiles({ platform, home, env }: Pick<HostContext, "platform" | "home" | "env">): readonly string[] {
  if (platform === "darwin") {
    const labels = ["dev.omo.doriface-host", "com.sisyphuslabs.doriface-host"];
    return labels.map((label) => join(home, "Library", "LaunchAgents", `${label}.plist`));
  }
  if (platform !== "linux") return [];
  return [join(env["XDG_CONFIG_HOME"] || join(home, ".config"), "systemd", "user", "doriface-host.service")];
}

/** The word after `--state-dir`: a plist's next string, or a unit's, quoted or plain. */
const STATE_DIR = /--state-dir(?:<\/string>\s*<string>([^<]*)|\s+"([^"]*)"|\s+(\S+))/;

/**
 * Whether a service is installed for this user that runs the host of `stateDir`, up or not. The setup skill's service
 * keeps a state folder of its own, and one that names none has the default, this app's.
 */
export function serviceRunsHostOf(stateDir: string, context: Pick<HostContext, "platform" | "home" | "env">): boolean {
  return serviceFiles(context)
    .filter((file) => existsSync(file))
    .some((file) => {
      const named = STATE_DIR.exec(readFileSync(file, "utf8"));
      return named === null || named.slice(1).includes(stateDir);
    });
}
