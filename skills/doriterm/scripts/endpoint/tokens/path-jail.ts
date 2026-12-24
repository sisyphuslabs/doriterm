import { existsSync, readlinkSync, realpathSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { ServedOp } from "../../src/bunshin/catalog.ts";
import { searchBase } from "../../src/dialect/search.ts";
import { isRaw, rawOf, text } from "../../src/json.ts";
import { denials, type Denial } from "./denial.ts";

// The executor's path jail (crates/bunshin-client/src/capability_token_path.rs at ef8b2205,
// `enforce_path_jail`): which argument of which op names a path, and how it is resolved.

export type JailFs = {
  /** Follows symlinks: a dangling link does not exist. */
  readonly exists: (path: string) => boolean;
  readonly realpath: (path: string) => string | undefined;
  /** Where a symlink points, dangling or not; undefined for anything else. */
  readonly linkTarget: (path: string) => string | undefined;
  /** The worker's working directory: what a relative path and an absent cwd resolve against. */
  readonly cwd: () => string;
};

const found = (read: () => string): string | undefined => {
  try {
    return read();
  } catch (error) {
    if (error instanceof Error) return undefined;
    throw error;
  }
};

export const nodeJailFs = (cwd: () => string = () => process.cwd()): JailFs => ({
  exists: existsSync,
  realpath: (path) => found(() => realpathSync.native(path)),
  linkTarget: (path) => found(() => readlinkSync(path)),
  cwd,
});

/**
 * The argument that names a file or folder, for each op an executor serves; null when none does. An
 * op that joins the served ones does not compile until it has its line here.
 */
const PATH_KEYS: Readonly<Record<ServedOp, string | null>> = {
  "fs.read": "path",
  "fs.write": "path",
  "fs.edit": "path",
  "fs.stat": "path",
  "fs.list": "path",
  "fs.grep": "path",
  "fs.glob": "pattern",
  shell: "cwd",
  "exec.command": "cwd",
  exec_command: "workdir",
  echo: null,
  write_stdin: null,
  wait_for_command: null,
  kill_terminal: null,
  "process.info": null,
  "mesh.message": null,
  "agent.restart": null,
  "doctor.report": null,
};
// bunshin's op, not served here; its rule stays with it.
const KEYS = new Map<string, string | null>([
  ...Object.entries(PATH_KEYS),
  ["release", "deployRoot"],
]);

const RUNS_IN_CWD = new Set(["shell", "exec.command", "exec_command"]);

/**
 * The arguments a call with a token runs with: its path made absolute here, and a command's folder
 * filled in. The op runs in a shell of the core, whose own folder may be another one than the
 * worker's, so the limit and the op both take the path from these.
 */
export const placedArgs = (op: string, args: unknown, cwd: () => string): unknown => {
  const key = KEYS.get(op) ?? undefined;
  if (key === undefined) return args;
  const given = isRaw(args) && Object.hasOwn(args, key) ? args[key] : undefined;
  if (typeof given === "string") {
    return isAbsolute(given) ? args : { ...rawOf(args), [key]: `${cwd()}/${given}` };
  }
  return RUNS_IN_CWD.has(op) ? { ...rawOf(args), [key]: cwd() } : args;
};

const pathOf = (op: string, args: unknown): string | undefined => {
  const value = text(rawOf(args), KEYS.get(op) ?? "");
  return value !== undefined && op === "fs.glob" ? searchBase(value) : value;
};

const namesIn = (path: string): string[] =>
  path.split("/").filter((name) => name !== "" && name !== ".");

const MAX_LINKS = 40;

// `canonicalize_nearest_existing`: walk up to the nearest ancestor that exists, resolve that, and
// put the missing names back. A missing path whose last name is `..` has no ancestor to walk to.
// A write follows a dangling link, so the walk does too.
const resolveNearestExisting = (path: string, fs: JailFs): string | undefined => {
  const names = namesIn(path);
  const missing: string[] = [];
  let links = 0;
  while (!fs.exists(`/${names.join("/")}`)) {
    const target = fs.linkTarget(`/${names.join("/")}`);
    const last = names.pop();
    if (target !== undefined) {
      if (++links > MAX_LINKS) return undefined;
      if (isAbsolute(target)) names.length = 0;
      names.push(...namesIn(target));
      continue;
    }
    if (last === undefined || last === "..") return undefined;
    missing.unshift(last);
  }
  const existing = fs.realpath(`/${names.join("/")}`);
  if (existing === undefined) return undefined;
  return missing.length === 0 ? existing : `${existing.replace(/\/$/, "")}/${missing.join("/")}`;
};

const within = (path: string, jail: string): boolean =>
  path === jail || path.startsWith(jail.endsWith("/") ? jail : `${jail}/`);

/** The jail is resolved first and for every op, so a token whose jail is missing admits nothing. */
export const jailDenial = (
  op: string,
  args: unknown,
  jail: string,
  fs: JailFs,
): Denial | undefined => {
  const canonicalJail = fs.realpath(jail);
  if (canonicalJail === undefined) return denials.invalidJail(jail);
  const path = pathOf(op, placedArgs(op, args, fs.cwd));
  if (path === undefined) return undefined;
  const resolved = resolveNearestExisting(path, fs);
  return resolved !== undefined && within(resolved, canonicalJail)
    ? undefined
    : denials.outsideJail(path, jail);
};
