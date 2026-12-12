import { parseSkillStatus, type SkillStatus } from "./agent-skill.ts";
import { isJsonObject, type JsonValue } from "./json.ts";

/** The herdr document each doriface-host writes on its own core, saying what that machine is. */
export const HOST_INFO_DOC = "doriface-host";

/** The operating systems a host reports, as Node's `process.platform` names them. */
export type HostOs = "darwin" | "linux" | "win32";

/** The `doriface-host` document: version 1. A newer host may add members; a reader takes the ones it knows. */
export interface HostInfo {
  readonly v: 1;
  readonly os: HostOs;
  /** The CPU architecture as `uname -m` names it (`x86_64`, `arm64`); absent from an older host. */
  readonly arch?: string;
  /** The OS release a person knows it by (`26` for macOS 26); absent where it says nothing (Linux) or from an older host. */
  readonly release?: string;
  /** Where the Doriterm agent skill stands on this machine; absent from a host older than it. */
  readonly skill?: SkillStatus;
}

const OSES: ReadonlySet<string> = new Set<HostOs>(["darwin", "linux", "win32"]);

const isHostOs = (value: unknown): value is HostOs => typeof value === "string" && OSES.has(value);

/** What the machine says about itself beyond its OS: Node's `process.arch` and the kernel release (`os.release()`). */
export interface HostFacts {
  readonly arch?: string;
  readonly kernel?: string;
}

/** Node's `process.arch` as `uname -m` prints it, the word people read in a machine list. */
const UNAME_ARCH: Readonly<Record<string, string>> = { x64: "x86_64", arm64: "arm64", ia32: "i686" };

/** A Darwin kernel's major version as the macOS release it ships in: Darwin 25 is macOS 26, Darwin 20 is macOS 11. */
function macRelease(kernel: string | undefined): string | undefined {
  const major = Number(kernel?.split(".")[0]);
  if (!Number.isInteger(major) || major < 20) return undefined;
  return major >= 25 ? String(major + 1) : String(major - 9);
}

/** The document for a host on `platform`, or undefined on an OS outside {@link HostOs} (it writes none). */
export function hostInfoFor(platform: string, facts: HostFacts = {}): HostInfo | undefined {
  if (!isHostOs(platform)) return undefined;
  const arch =
    facts.arch === undefined ? undefined : Object.hasOwn(UNAME_ARCH, facts.arch) ? UNAME_ARCH[facts.arch] : facts.arch;
  const release = platform === "darwin" ? macRelease(facts.kernel) : undefined;
  return {
    v: 1,
    os: platform,
    ...(arch === undefined ? {} : { arch }),
    ...(release === undefined ? {} : { release }),
  };
}

const OS_NAME: Readonly<Record<HostOs, string>> = { darwin: "macOS", linux: "Linux", win32: "Windows" };

/** "macOS 26", "Linux": the system as a machine list names it. */
export const systemName = (info: Pick<HostInfo, "os" | "release">): string =>
  info.release === undefined ? OS_NAME[info.os] : `${OS_NAME[info.os]} ${info.release}`;

const word = (value: JsonValue | undefined): string | undefined =>
  typeof value === "string" && value !== "" && value.length <= 32 ? value : undefined;

/** A `doriface-host` document's value, or undefined when it is absent (`null`), of another version, or malformed. */
export function parseHostInfo(value: JsonValue): HostInfo | undefined {
  if (!isJsonObject(value) || value["v"] !== 1) return undefined;
  const os = value["os"];
  if (!isHostOs(os)) return undefined;
  const skill = parseSkillStatus(value["skill"]);
  const arch = word(value["arch"]);
  const release = word(value["release"]);
  return {
    v: 1,
    os,
    ...(arch === undefined ? {} : { arch }),
    ...(release === undefined ? {} : { release }),
    ...(skill === undefined ? {} : { skill }),
  };
}
