import { existsSync, realpathSync } from "node:fs";
import { isAbsolute } from "node:path";
import { isRaw } from "../../src/json.ts";
import { denials, type Denial } from "./denial.ts";

// The executor's path jail (crates/bunshin-client/src/capability_token_path.rs at ef8b2205,
// `enforce_path_jail`): which argument of which op names a path, and how it is resolved.

export type JailFs = {
  /** Follows symlinks: a dangling link does not exist. */
  readonly exists: (path: string) => boolean;
  readonly realpath: (path: string) => string | undefined;
  /** The worker's working directory: what a relative path and an absent cwd resolve against. */
  readonly cwd: () => string;
};

export const nodeJailFs = (cwd: () => string = () => process.cwd()): JailFs => ({
  exists: existsSync,
  realpath: (path) => {
    try {
      return realpathSync.native(path);
    } catch (error) {
      if (error instanceof Error) return undefined;
      throw error;
    }
  },
  cwd,
});

const PATH_KEYS: ReadonlyMap<string, string> = new Map([
  ["fs.read", "path"],
  ["fs.write", "path"],
  ["fs.stat", "path"],
  ["fs.list", "path"],
  ["fs.grep", "path"],
  ["release", "deployRoot"],
  ["exec_command", "workdir"],
  ["shell", "cwd"],
  ["exec.command", "cwd"],
]);

const RUNS_IN_CWD = new Set(["shell", "exec.command", "exec_command"]);

const effectivePath = (op: string, args: unknown, fs: JailFs): string | undefined => {
  const key = PATH_KEYS.get(op);
  if (key === undefined) return undefined;
  const value = isRaw(args) && Object.hasOwn(args, key) ? args[key] : undefined;
  if (value === undefined) return RUNS_IN_CWD.has(op) ? fs.cwd() : undefined;
  return typeof value === "string" ? value : undefined;
};

// `canonicalize_nearest_existing`: walk up to the nearest ancestor that exists, resolve that, and
// put the missing names back. A missing path whose last name is `..` has no ancestor to walk to.
const resolveNearestExisting = (path: string, fs: JailFs): string | undefined => {
  const absolute = isAbsolute(path) ? path : `${fs.cwd()}/${path}`;
  const names = absolute.split("/").filter((name) => name !== "" && name !== ".");
  const missing: string[] = [];
  while (!fs.exists(`/${names.join("/")}`)) {
    const last = names.pop();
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
  const path = effectivePath(op, args, fs);
  if (path === undefined) return undefined;
  const resolved = resolveNearestExisting(path, fs);
  return resolved !== undefined && within(resolved, canonicalJail)
    ? undefined
    : denials.outsideJail(path, jail);
};
