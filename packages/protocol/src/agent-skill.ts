import { isJsonObject, type JsonValue } from "./json.ts";

/**
 * Where the Doriterm agent skill stands in one agent skill directory: `installed` is a copy this host build wrote (or a
 * newer host's), `outdated` one an older host wrote, `missing` none, and `foreign` a `doriterm` directory no host wrote,
 * which a host never overwrites or removes.
 */
export type SkillState = "installed" | "outdated" | "missing" | "foreign";

/**
 * Why a `foreign` copy is left alone: `edited`, a copy a host wrote that the person changed since, or `unmanaged`, one
 * no host wrote (a clone, a link, a folder made by hand). Absent from an older host, which reads both as foreign.
 */
export type SkillKept = "edited" | "unmanaged";

/**
 * Why an outdated copy waits instead of being updated now: `open-session`, an omo session on this computer has its
 * extension loaded and would reload it mid-work. Absent from an older host, which never waits; a newer host's reason
 * this reader does not know is dropped, leaving the copy outdated.
 */
export type SkillWait = "open-session";

export type SkillDirStatus = {
  /** The agent skill directory, as the host shows it (`~/.agents/skills`). */
  readonly dir: string;
  readonly state: SkillState;
  /** The host version that wrote the copy, for `installed`, `outdated` and an `edited` one. */
  readonly version?: string;
  readonly kept?: SkillKept;
  /** Set while the host leaves this outdated copy for later, and what it waits for. Absent from an older host. */
  readonly waiting?: SkillWait;
};

/** One skill a host carries, by its directory name (`doriterm`). */
export type NamedSkillStatus = {
  readonly name: string;
  readonly bundled: string | null;
  readonly dirs: readonly SkillDirStatus[];
};

/** A copy an update reached: which skill, in which directory. */
export type SkillUpdateEntry = { readonly skill: string; readonly dir: string };

/**
 * What a host did to the skills once it ran a new version (after the app updated): the copies it updated, and the ones
 * it left alone and why. `id` changes only when the host did something new, so a client shows each one once.
 */
export type SkillUpdate = {
  readonly id: string;
  /** When the host made it (ISO 8601): a client shows only a recent one, not one a newly paired device never saw happen. */
  readonly at: string;
  readonly version: string;
  readonly updated: readonly SkillUpdateEntry[];
  readonly kept: readonly (SkillUpdateEntry & { readonly kept: SkillKept })[];
};

/**
 * What a host reports about its agent skills, in its `doriface-host` document and from `skill status --json`. The
 * top-level `bundled` and `dirs` are the `doriterm` skill, as an older client reads them; `skills` lists every skill
 * (absent from an older host), and `update` the last update the host made.
 */
export type SkillStatus = {
  /** The skill version this host build carries (the host's version), or null when the build carries none. */
  readonly bundled: string | null;
  readonly dirs: readonly SkillDirStatus[];
  readonly skills?: readonly NamedSkillStatus[];
  readonly update?: SkillUpdate;
};

const STATES: ReadonlySet<string> = new Set<SkillState>(["installed", "outdated", "missing", "foreign"]);
const KEPT: ReadonlySet<string> = new Set<SkillKept>(["edited", "unmanaged"]);
const WAITS: ReadonlySet<string> = new Set<SkillWait>(["open-session"]);

const isSkillState = (value: unknown): value is SkillState => typeof value === "string" && STATES.has(value);
const isKept = (value: unknown): value is SkillKept => typeof value === "string" && KEPT.has(value);
const isWait = (value: unknown): value is SkillWait => typeof value === "string" && WAITS.has(value);

function parseDir(value: JsonValue): SkillDirStatus | undefined {
  if (!isJsonObject(value)) return undefined;
  const { dir, state, version, kept, waiting } = value;
  if (typeof dir !== "string" || !isSkillState(state)) return undefined;
  if (version !== undefined && typeof version !== "string") return undefined;
  return {
    dir,
    state,
    ...(version === undefined ? {} : { version }),
    // A reason a newer host invents is read as no reason: the copy is still left alone.
    ...(isKept(kept) ? { kept } : {}),
    // A wait a newer host invents is read as no wait: the copy still reads outdated.
    ...(isWait(waiting) ? { waiting } : {}),
  };
}

function parseDirs(value: JsonValue | undefined): SkillDirStatus[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const parsed = value.map(parseDir);
  return parsed.every((dir) => dir !== undefined) ? parsed.filter((dir) => dir !== undefined) : undefined;
}

function parseNamed(value: JsonValue): NamedSkillStatus | undefined {
  if (!isJsonObject(value)) return undefined;
  const { name, bundled } = value;
  const dirs = parseDirs(value["dirs"]);
  if (typeof name !== "string" || (bundled !== null && typeof bundled !== "string") || dirs === undefined)
    return undefined;
  return { name, bundled, dirs };
}

function parseEntry(value: JsonValue): SkillUpdateEntry | undefined {
  if (!isJsonObject(value)) return undefined;
  const { skill, dir } = value;
  return typeof skill === "string" && typeof dir === "string" ? { skill, dir } : undefined;
}

/** A skill update as a host wrote it, or undefined for any other shape; an entry it cannot read is dropped. */
export function parseSkillUpdate(value: JsonValue | undefined): SkillUpdate | undefined {
  if (value === undefined || !isJsonObject(value)) return undefined;
  const { id, at, version, updated, kept } = value;
  if (typeof id !== "string" || typeof at !== "string" || typeof version !== "string") return undefined;
  if (!Array.isArray(updated) || !Array.isArray(kept)) return undefined;
  const done = updated.map(parseEntry).filter((entry) => entry !== undefined);
  const left = kept.flatMap((each) => {
    const entry = parseEntry(each);
    const why = isJsonObject(each) ? each["kept"] : undefined;
    return entry === undefined || !isKept(why) ? [] : [{ ...entry, kept: why }];
  });
  return { id, at, version, updated: done, kept: left };
}

/** A skill status as a host wrote it, or undefined for any other shape; a malformed `skills` or `update` is dropped. */
export function parseSkillStatus(value: JsonValue | undefined): SkillStatus | undefined {
  if (value === undefined || !isJsonObject(value)) return undefined;
  const { bundled } = value;
  if (bundled !== null && typeof bundled !== "string") return undefined;
  const dirs = parseDirs(value["dirs"]);
  if (dirs === undefined) return undefined;
  const raw = value["skills"];
  const named = Array.isArray(raw) ? raw.map(parseNamed) : undefined;
  const skills = named?.every((skill) => skill !== undefined)
    ? named.filter((skill) => skill !== undefined)
    : undefined;
  const update = parseSkillUpdate(value["update"]);
  return {
    bundled,
    dirs,
    ...(skills === undefined ? {} : { skills }),
    ...(update === undefined ? {} : { update }),
  };
}

/** Every skill a status names: `skills` from a newer host, else the one `doriterm` skill at the top level. */
export const skillsOf = (status: SkillStatus): readonly NamedSkillStatus[] =>
  status.skills ?? [{ name: "doriterm", bundled: status.bundled, dirs: status.dirs }];

/**
 * The document a client writes on a machine's core to ask that machine's host to install (or update) the agent skill:
 * `{request}`, which the host answers in place with `done` (and the status after it) or `error`. Anyone who can write a
 * core's documents already reaches its shells, so the request grants no more than they hold.
 */
export const SKILL_REQUEST_DOC = "doriface-skill";

export type SkillRequestDoc =
  | { readonly request: string }
  | { readonly request: string; readonly done: SkillStatus }
  | { readonly request: string; readonly error: string };

/** The request document as written, or undefined for anything else. */
export function parseSkillRequestDoc(value: JsonValue): SkillRequestDoc | undefined {
  if (!isJsonObject(value)) return undefined;
  const { request, done, error } = value;
  if (typeof request !== "string" || request === "") return undefined;
  if (typeof error === "string") return { request, error };
  if (done !== undefined) {
    const status = parseSkillStatus(done);
    return status === undefined ? undefined : { request, done: status };
  }
  return { request };
}
