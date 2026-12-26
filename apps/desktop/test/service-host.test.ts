import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { renderPlist, renderUnit, type SetupOs, setupPaths } from "../../host/scripts/setup/render.ts";
import { serviceRunsHostOf } from "../src/main/service-host.ts";

const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

const tools = { bun: "/usr/bin/bun", hc: "/usr/bin/hc", shell: "/bin/sh" };

function user(platform: NodeJS.Platform) {
  const home = mkdtempSync(join(tmpdir(), "dd-service-"));
  homes.push(home);
  const dir = join(home, ".local", "state", "doriface-host");
  return {
    home,
    dir,
    write(path: string, text: string) {
      mkdirSync(dirname(join(home, path)), { recursive: true });
      writeFileSync(join(home, path), text);
    },
    runs: (env: Record<string, string> = {}) => serviceRunsHostOf(dir, { platform, home, env }),
  };
}

const UNIT = ".config/systemd/user/doriface-host.service";
const PLIST = "Library/LaunchAgents/dev.omo.doriface-host.plist";

describe("serviceRunsHostOf: a service that runs the app's own host (#5208)", () => {
  test("Linux: the one-step installer's unit, also under XDG_CONFIG_HOME", () => {
    const linux = user("linux");
    expect(linux.runs()).toBe(false);
    const unit = `[Service]\nExecStart="/home/u/doriface-host" --hc "/usr/bin/hc" --state-dir "${linux.dir}" --auto-update stable\n`;
    linux.write(UNIT, unit);
    expect(linux.runs()).toBe(true);
    expect(linux.runs({ XDG_CONFIG_HOME: join(linux.home, "cfg") })).toBe(false);
    linux.write("cfg/systemd/user/doriface-host.service", unit);
    expect(linux.runs({ XDG_CONFIG_HOME: join(linux.home, "cfg") })).toBe(true);
  });

  test("macOS: the one-step installer's LaunchAgent", () => {
    const mac = user("darwin");
    expect(mac.runs()).toBe(false);
    mac.write(PLIST, `<array>\n<string>--state-dir</string>\n    <string>${mac.dir}</string>\n</array>`);
    expect(mac.runs()).toBe(true);
  });

  test("a service that names no state folder runs the default one, the app's", () => {
    const linux = user("linux");
    linux.write(UNIT, "[Service]\nExecStart=/usr/bin/doriface-host\n");
    expect(linux.runs()).toBe(true);
  });

  test.each<[SetupOs, NodeJS.Platform]>([
    ["linux", "linux"],
    ["mac", "darwin"],
  ])("the setup skill's own service on %s counts only when it is set to the app's folder", (os, platform) => {
    const own = user(platform);
    const install = (stateDir?: string): void => {
      const paths = setupPaths(os, own.home, {}, tools, { stateDir });
      own.write(paths.serviceFile.slice(own.home.length + 1), os === "mac" ? renderPlist(paths) : renderUnit(paths));
    };
    install();
    expect(own.runs()).toBe(false);
    install(own.dir);
    expect(own.runs()).toBe(true);
  });

  test("Windows has no service: the app carries the host there", () => {
    const windows = user("win32");
    windows.write(UNIT, "[Service]\n");
    windows.write(PLIST, "<plist/>");
    expect(windows.runs()).toBe(false);
  });
});
