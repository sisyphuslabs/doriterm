import type { TelemetryEnv } from "@doriface/telemetry";
import { existsSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";

/** The LaunchAgent label install.sh gives the macOS service, which launchd names in `XPC_SERVICE_NAME`. */
export const LAUNCH_AGENT = "dev.omo.doriface-host";

/** Where systemd keeps the users it lets run services without a login session (`loginctl enable-linger`). */
const LINGER_DIR = "/var/lib/systemd/linger";

/** What the check reads of this machine; tests pass their own. */
export interface ServiceProbe {
  readonly platform: NodeJS.Platform;
  readonly env: TelemetryEnv;
  readonly home: string;
  readonly user: () => string;
  readonly exists: (path: string) => boolean;
}

export const systemProbe = (env: TelemetryEnv): ServiceProbe => ({
  platform: process.platform,
  env,
  home: env["HOME"] ?? homedir(),
  user: () => userInfo().username,
  exists: existsSync,
});

/**
 * Whether the service install.sh writes keeps this host running across logout and reboot (`omo.service_persistent`):
 * on Linux its systemd user unit with lingering on for the user, without which systemd stops a user's services at
 * logout and starts none at boot; on macOS its LaunchAgent, which launchd starts at every login. Undefined where
 * install.sh writes no service. Only whether those files exist reaches the event: no path and no user name.
 */
export function servicePersistentOf(probe: ServiceProbe): boolean | undefined {
  if (probe.platform === "darwin") {
    return probe.exists(join(probe.home, "Library", "LaunchAgents", `${LAUNCH_AGENT}.plist`));
  }
  if (probe.platform !== "linux") return undefined;
  const config = probe.env["XDG_CONFIG_HOME"] || join(probe.home, ".config");
  return (
    probe.exists(join(config, "systemd", "user", "doriface-host.service")) &&
    probe.exists(join(LINGER_DIR, probe.user()))
  );
}
