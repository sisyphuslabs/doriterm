import { describe, expect, test } from "bun:test";
import { type ServiceProbe, servicePersistentOf } from "./service-persistent.ts";

/** A machine with only `files` on it. */
const machine = (platform: NodeJS.Platform, files: readonly string[], env: ServiceProbe["env"] = {}): ServiceProbe => ({
  platform,
  env,
  home: "/home/ada",
  user: () => "ada",
  exists: (path) => files.includes(path),
});

const UNIT = "/home/ada/.config/systemd/user/doriface-host.service";
const LINGER = "/var/lib/systemd/linger/ada";

describe("a host's service survives logout and reboot", () => {
  test("on Linux only with install.sh's user unit and lingering on", () => {
    expect(servicePersistentOf(machine("linux", [UNIT, LINGER]))).toBe(true);
    expect(servicePersistentOf(machine("linux", [UNIT]))).toBe(false);
    expect(servicePersistentOf(machine("linux", [LINGER]))).toBe(false);
    expect(servicePersistentOf(machine("linux", []))).toBe(false);
  });

  test("on Linux the unit is looked for where install.sh writes it: under XDG_CONFIG_HOME when that is set", () => {
    const unit = "/cfg/systemd/user/doriface-host.service";
    expect(servicePersistentOf(machine("linux", [unit, LINGER], { XDG_CONFIG_HOME: "/cfg" }))).toBe(true);
    expect(servicePersistentOf(machine("linux", [UNIT, LINGER], { XDG_CONFIG_HOME: "" }))).toBe(true);
  });

  test("on macOS with install.sh's LaunchAgent; elsewhere there is no service to ask about", () => {
    const plist = "/home/ada/Library/LaunchAgents/dev.omo.doriface-host.plist";
    expect(servicePersistentOf(machine("darwin", [plist]))).toBe(true);
    expect(servicePersistentOf(machine("darwin", []))).toBe(false);
    expect(servicePersistentOf(machine("win32", [UNIT, LINGER, plist]))).toBeUndefined();
  });
});
