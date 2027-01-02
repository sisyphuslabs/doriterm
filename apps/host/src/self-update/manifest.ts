/** The host's signed update manifest at get.doriterm.com/host/<channel>/manifest.json (#1969). */
import { field } from "../rpc-lines.ts";

export type HostTarget = "linux-x64" | "linux-arm64" | "mac-x64" | "mac-arm64";

export interface HostBuild {
  readonly url: string;
  readonly sha256: string;
  readonly size: number;
}

export interface HostManifest {
  readonly version: string;
  /** The channel it was signed for; beta may be offered stable's manifest when stable is newer, never the reverse. */
  readonly channel: "stable" | "beta";
  /** The percentage of hosts offered this version, 0 to 100. */
  readonly rollout: number;
  /** The lowest version that can update itself to this one; below it, install.sh is the way up. */
  readonly minimum?: string;
  /**
   * When the release mirror signed it, in UTC seconds. Optional: manifests signed before it existed have none, and a host
   * older than it ignores it, as it reads only the fields it names.
   */
  readonly issued?: number;
  readonly targets: Readonly<Partial<Record<HostTarget, HostBuild>>>;
}

// Semantic versioning: no number, in the core or a numeric prerelease identifier, starts with 0 unless it is 0 (#1983).
const NUMBER = "(?:0|[1-9]\\d*)";
const IDENTIFIER = `(?:${NUMBER}|\\d*[A-Za-z][0-9A-Za-z]*)`;
const VERSION = new RegExp(`^${NUMBER}\\.${NUMBER}\\.${NUMBER}(?:-${IDENTIFIER}(?:\\.${IDENTIFIER})*)?$`);
const TARGETS: readonly HostTarget[] = ["linux-x64", "linux-arm64", "mac-x64", "mac-arm64"];

/** The build this host runs as, or undefined where none ships (Windows takes the host with the desktop app). */
export function hostTarget(platform: NodeJS.Platform, arch: string): HostTarget | undefined {
  const os = platform === "linux" ? "linux" : platform === "darwin" ? "mac" : undefined;
  const cpu = arch === "x64" || arch === "arm64" ? arch : undefined;
  return os === undefined || cpu === undefined ? undefined : `${os}-${cpu}`;
}

/** A manifest whose signature already checked out; anything malformed is null, never a partial manifest. */
export function parseHostManifest(text: string): HostManifest | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  const version = field(value, "version");
  const rollout = field(value, "rollout");
  const minimum = field(value, "minimum");
  const channel = field(value, "channel");
  const issued = field(value, "issued");
  if (channel !== "stable" && channel !== "beta") return null;
  if (issued !== undefined && (typeof issued !== "number" || !Number.isSafeInteger(issued) || issued <= 0)) return null;
  if (typeof version !== "string" || !VERSION.test(version)) return null;
  if (typeof rollout !== "number" || !Number.isInteger(rollout) || rollout < 0 || rollout > 100) return null;
  if (minimum !== undefined && (typeof minimum !== "string" || !VERSION.test(minimum))) return null;
  const targets: Partial<Record<HostTarget, HostBuild>> = {};
  for (const target of TARGETS) {
    const build = field(field(value, "targets"), target);
    if (build === undefined) continue;
    const url = field(build, "url");
    const sha256 = field(build, "sha256");
    const size = field(build, "size");
    if (typeof url !== "string" || !URL.canParse(url) || typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) {
      return null;
    }
    if (typeof size !== "number" || !Number.isInteger(size) || size <= 0) return null;
    targets[target] = { url, sha256, size };
  }
  return {
    version,
    channel,
    rollout,
    targets,
    ...(minimum === undefined ? {} : { minimum }),
    ...(issued === undefined ? {} : { issued }),
  };
}
