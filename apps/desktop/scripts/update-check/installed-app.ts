/** The installed Doriterm on this machine, as the update check sees it from outside: its version and its processes. */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export type Kind = "nsis" | "appimage" | "deb";

export interface InstalledApp {
  /** What to start now: an update renames an AppImage to the new version's name. */
  exe(): string;
  version(): string;
  /** The app's own processes, without the renderers and helpers Chromium starts under it. */
  mainPids(): number[];
}

/** An AppImage carries no version to ask for, so it is known by the sha256 its release lists. */
export interface Release {
  readonly version: string;
  readonly sha256: string;
}

const powershell = (command: string): string =>
  execFileSync("powershell.exe", ["-NoProfile", "-Command", command], { encoding: "utf8" }).trim();

const windowsApp = (exe: string): InstalledApp => ({
  exe: () => exe,
  // Windows keeps a four-part version. The file is away for a moment while the installer replaces it.
  version: () =>
    powershell(`(Get-Item '${exe}' -ErrorAction SilentlyContinue).VersionInfo.ProductVersion`)
      .split(".")
      .slice(0, 3)
      .join("."),
  mainPids: () =>
    powershell(
      `Get-CimInstance Win32_Process -Filter "Name='Doriterm.exe'" | Where-Object { $_.CommandLine -notmatch '--type=' } | ForEach-Object { $_.ProcessId }`,
    )
      .split(/\s+/)
      .filter((pid) => pid !== "")
      .map(Number),
});

/** Linux: every process whose program lies in the package's folder or in an AppImage mounted under `mounts`. */
function linuxMainPids(mounts: string): number[] {
  return readdirSync("/proc")
    .filter((name) => /^\d+$/.test(name))
    .filter((pid) => {
      try {
        const program = readlinkSync(`/proc/${pid}/exe`).replace(/ \(deleted\)$/, "");
        const ours =
          (program.startsWith("/opt/Doriterm/") || program.startsWith(join(mounts, ".mount_Dori"))) &&
          /\/doriterm$/i.test(program);
        return ours && !readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("--type=");
      } catch {
        // The process ended between the listing and the read, or belongs to another user.
        return false;
      }
    })
    .map(Number);
}

const debApp = (exe: string): InstalledApp => ({
  exe: () => exe,
  version: () => execFileSync("dpkg-query", ["-W", "-f", "${Version}", "doriterm"], { encoding: "utf8" }).trim(),
  mainPids: () => linuxMainPids(tmpdir()),
});

function appImage(first: string, releases: readonly Release[]): InstalledApp {
  const folder = dirname(first);
  // An AppImage mounts itself in the temporary folder it was started with.
  const mounts = tmpdir();
  const exe = (): string => {
    // The app keeps the version it updates from under a second name until the new one has started (#5055).
    const images = readdirSync(folder).filter((name) => /(?<!\.previous)\.AppImage$/.test(name));
    if (images.length !== 1)
      throw new Error(`expected one AppImage in ${folder}, found ${images.join(", ") || "none"}`);
    return join(folder, images[0] ?? "");
  };
  return {
    exe,
    version: () => {
      const sha256 = createHash("sha256").update(readFileSync(exe())).digest("hex");
      return releases.find((release) => release.sha256 === sha256)?.version ?? "unknown";
    },
    mainPids: () => linuxMainPids(mounts),
  };
}

export function installedApp(kind: Kind, exe: string, releases: readonly Release[]): InstalledApp {
  switch (kind) {
    case "nsis":
      return windowsApp(exe);
    case "deb":
      return debApp(exe);
    case "appimage":
      return appImage(exe, releases);
    default:
      throw new Error(`unknown kind ${String(kind satisfies never)}`);
  }
}
