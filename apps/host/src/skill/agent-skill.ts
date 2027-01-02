import type { SkillDirStatus, SkillKept, SkillState, SkillStatus } from "@doriface/protocol";
import { createHash } from "node:crypto";
import { lstat, readdir, readFile, rm } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { compareVersions } from "@doriface/protocol/release-version";
import { isRecord } from "../state/files.ts";
import type { SkillFile } from "./bundle-macro.ts";
import { omoSessionOpen, type OmoSessionProbe } from "./omo-sessions.ts";
import { withSkillLock, writeSkillDir } from "./skill-write.ts";

/** The first skill's directory name in every agent skill directory, which is also its `name` in SKILL.md. */
export const SKILL_NAME = "doriterm";

/** The file a host writes beside the skill: which host version wrote it, and what it wrote. */
export const MARKER_FILE = ".doriface-host.json";

const WRITER = "doriface-host";

export interface SkillBundle {
  /** The skill's directory name, which is also its `name` in SKILL.md. */
  readonly name: string;
  readonly version: string;
  readonly files: readonly SkillFile[];
  /** An omo extension goes under omo's `extensions/` directory instead of an agent skill directory. */
  readonly kind?: "omo-extension";
}

/** One agent skill directory: where it is, and how the host shows it (`~/.agents/skills`). */
export interface SkillTarget {
  readonly path: string;
  readonly shown: string;
}

export type InstallAction = "written" | "updated" | "unchanged" | "edited" | "foreign" | "waiting" | "failed";
export type UninstallAction = "removed" | "missing" | "foreign" | "failed";

export interface DirResult<A> {
  readonly dir: string;
  readonly action: A;
  /** Why it failed, for `failed`. */
  readonly error?: string;
}

/** One line per directory that failed, with the reason it gave. */
export const failuresOf = (results: readonly DirResult<InstallAction>[]): string[] =>
  results.filter((result) => result.action === "failed").map((result) => `${result.dir}: ${result.error ?? "failed"}`);

interface Marker {
  readonly version: string;
  readonly digest: string;
}

/** The bundle's content, so a copy of the same version written by another build (a dev checkout) reads as outdated. */
export function bundleDigest(files: readonly SkillFile[]): string {
  const hash = createHash("sha256");
  for (const file of files.toSorted((a, b) => (a.path < b.path ? -1 : 1))) hash.update(`${file.path}\0${file.text}\0`);
  return hash.digest("hex");
}

/** What is at `<dir>/doriterm`: nothing, a real directory, or something else (a symlink or a file), which is foreign. */
async function entryKind(path: string): Promise<"none" | "dir" | "other"> {
  try {
    const entry = await lstat(path);
    return entry.isDirectory() ? "dir" : "other";
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return "none";
    throw error;
  }
}

async function readMarker(skillDir: string): Promise<Marker | undefined> {
  let value: unknown;
  try {
    value = JSON.parse(await readFile(join(skillDir, MARKER_FILE), "utf8"));
  } catch {
    return undefined;
  }
  if (!isRecord(value) || value["writer"] !== WRITER) return undefined;
  const { version, digest } = value;
  return typeof version === "string" && typeof digest === "string" ? { version, digest } : undefined;
}

interface Found {
  readonly state: SkillState;
  readonly version?: string;
  /** What a host wrote there, by its marker. */
  readonly digest?: string;
  /** Why a host leaves it alone: the person changed a copy a host wrote, or no host wrote it. */
  readonly kept?: SkillKept;
}

/**
 * The digest of what is on disk now, the host's own marker left out: equal to the marker's when nobody changed it. A
 * host writes only folders and regular files, so a link or anything else in the copy is the person's: undefined.
 */
async function onDiskDigest(skillDir: string): Promise<string | undefined> {
  const entries = await readdir(skillDir, { recursive: true, withFileTypes: true });
  if (entries.some((entry) => !entry.isFile() && !entry.isDirectory())) return undefined;
  const files = await Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map(async (entry) => {
        const path = join(entry.parentPath, entry.name);
        return { path: relative(skillDir, path).split(sep).join("/"), text: await readFile(path, "utf8") };
      }),
  );
  return bundleDigest(files.filter((file) => file.path !== MARKER_FILE));
}

async function find(bundle: SkillBundle, target: SkillTarget): Promise<Found> {
  const skillDir = join(target.path, bundle.name);
  const kind = await entryKind(skillDir);
  if (kind === "none") return { state: "missing" };
  const marker = kind === "dir" ? await readMarker(skillDir) : undefined;
  if (marker === undefined) return { state: "foreign", kept: "unmanaged" };
  // A copy the person changed is theirs now: never overwritten, whatever version wrote it.
  if ((await onDiskDigest(skillDir)) !== marker.digest)
    return { state: "foreign", kept: "edited", version: marker.version, digest: marker.digest };
  // The same files are current whatever version wrote them: writing them again would make running agents reload (#5249).
  // A newer host's copy is left as it is: a host never takes the skill back to an older version.
  const current =
    bundle.files.length === 0 ||
    marker.digest === bundleDigest(bundle.files) ||
    compareVersions(marker.version, bundle.version) > 0;
  return { state: current ? "installed" : "outdated", version: marker.version };
}

const dirStatus = (target: SkillTarget, found: Found): SkillDirStatus => ({
  dir: target.shown,
  state: found.state,
  ...(found.version === undefined ? {} : { version: found.version }),
  ...(found.kept === undefined ? {} : { kept: found.kept }),
});

export async function skillStatus(bundle: SkillBundle, targets: readonly SkillTarget[]): Promise<SkillStatus> {
  const dirs = await Promise.all(targets.map(async (target) => dirStatus(target, await find(bundle, target))));
  return { bundled: bundle.files.length === 0 ? null : bundle.version, dirs };
}

const markerOf = (bundle: SkillBundle, installedAt: Date) => ({
  file: MARKER_FILE,
  text: `${JSON.stringify(
    {
      writer: WRITER,
      version: bundle.version,
      digest: bundleDigest(bundle.files),
      installedAt: installedAt.toISOString(),
    },
    null,
    2,
  )}\n`,
});

const failed = <A>(dir: string, error: unknown): DirResult<A | "failed"> => ({
  dir,
  action: "failed",
  error: error instanceof Error ? error.message : String(error),
});

export class NoBundledSkill extends Error {
  override readonly name = "NoBundledSkill";
  constructor() {
    super("this doriface-host build carries no agent skill");
  }
}

async function installOne(
  bundle: SkillBundle,
  target: SkillTarget,
  now: () => Date,
  outdatedOnly: boolean,
  probe: Partial<OmoSessionProbe>,
): Promise<DirResult<InstallAction>> {
  const { state, kept, version, digest } = await find(bundle, target);
  // An edited copy counts as an update left undone only when this host carries newer, other files than were written.
  if (state === "foreign" && kept === "edited") {
    const newer = compareVersions(version ?? "0", bundle.version) < 0 && digest !== bundleDigest(bundle.files);
    return { dir: target.shown, action: newer ? "edited" : "unchanged" };
  }
  if (state === "foreign") return { dir: target.shown, action: "foreign" };
  const write = state === "outdated" || (state === "missing" && !outdatedOnly);
  if (!write) return { dir: target.shown, action: "unchanged" };
  // An automatic update to omo's extension waits while an omo session has it loaded, since a write makes every open
  // session reload its extensions mid-work (#5249). Only the person's own install writes at once.
  const defers =
    outdatedOnly &&
    state === "outdated" &&
    bundle.kind === "omo-extension" &&
    (await omoSessionOpen(dirname(target.path), probe));
  if (defers) return { dir: target.shown, action: "waiting" };
  await writeSkillDir(target.path, bundle.name, bundle.files, markerOf(bundle, now()), state === "outdated");
  return { dir: target.shown, action: state === "outdated" ? "updated" : "written" };
}

/**
 * Installs the bundled skill where it is missing and updates a copy an older host wrote; `outdatedOnly` updates and
 * writes nothing new (what a host does after it updated itself). A foreign copy is never touched. Each directory is
 * tried on its own: one that fails is reported `failed` and the others still are written.
 */
export async function installSkill(
  bundle: SkillBundle,
  targets: readonly SkillTarget[],
  now: () => Date,
  outdatedOnly = false,
  probe: Partial<OmoSessionProbe> = {},
): Promise<readonly DirResult<InstallAction>[]> {
  if (bundle.files.length === 0) throw new NoBundledSkill();
  const results: DirResult<InstallAction>[] = [];
  for (const target of targets) {
    const attempt = installOne(bundle, target, now, outdatedOnly, probe);
    // oxlint-disable-next-line no-await-in-loop -- one directory after another, in the order they are reported
    results.push(await attempt.catch((error: unknown) => failed(target.shown, error)));
  }
  return results;
}

/** Removes the copies a host wrote, under the install lock; a foreign `doriterm` directory stays. */
export async function uninstallSkill(
  bundle: SkillBundle,
  targets: readonly SkillTarget[],
): Promise<readonly DirResult<UninstallAction>[]> {
  return Promise.all(
    targets.map(async (target): Promise<DirResult<UninstallAction>> => {
      try {
        if ((await entryKind(target.path)) === "none") return { dir: target.shown, action: "missing" };
        return await withSkillLock(target.path, bundle.name, async (): Promise<DirResult<UninstallAction>> => {
          const { state } = await find(bundle, target);
          if (state === "missing" || state === "foreign") return { dir: target.shown, action: state };
          await rm(join(target.path, bundle.name), { recursive: true, force: true });
          return { dir: target.shown, action: "removed" };
        });
      } catch (error) {
        return failed(target.shown, error);
      }
    }),
  );
}
