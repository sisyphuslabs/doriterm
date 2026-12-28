import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { DoritermError } from "./errors.ts";
import { isRaw } from "./json.ts";

export type HcOptions = { readonly socket?: string; readonly session?: string };

export type HcWhere = {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly home: string;
  readonly uid: number | undefined;
  readonly exists: (path: string) => boolean;
  readonly read: (path: string) => string | undefined;
};

export type HcConfig = { readonly socket?: string; readonly waitTimeout?: number };

/** An environment variable, with an empty value read as unset (as XDG asks). */
export const setting = (
  env: Readonly<Record<string, string | undefined>>,
  key: string,
): string | undefined => {
  const value = env[key];
  return value === undefined || value === "" ? undefined : value;
};

const readText = (path: string): string | undefined => {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
};

export const processWhere = (): HcWhere => ({
  env: process.env,
  home: homedir(),
  uid: typeof process.getuid === "function" ? process.getuid() : undefined,
  exists: existsSync,
  read: readText,
});

const parseToml = (path: string, source: string): unknown => {
  try {
    return Bun.TOML.parse(source);
  } catch (error) {
    throw new DoritermError(
      "hc_config",
      `${path} is not valid TOML: ${String(error)}`,
      "fix the file: hc reads the same one",
    );
  }
};

const readConfig = (where: HcWhere, path: string): string | undefined => {
  try {
    return where.read(path);
  } catch (error) {
    throw new DoritermError(
      "hc_config",
      `${path} could not be read: ${String(error)}`,
      "make it a readable file or remove it",
    );
  }
};

// hc's own rule for a relative or ~ path could not be confirmed. Reading "~/" as home and a
// relative path from the config's folder is the reading that cannot point outside the person's files.
const socketFrom = (where: HcWhere, path: string, socket: string): string => {
  if (socket.startsWith("~/")) return join(where.home, socket.slice(2));
  return isAbsolute(socket) ? socket : resolve(dirname(path), socket);
};

export const hcConfig = (where: HcWhere): HcConfig => {
  const dir = setting(where.env, "XDG_CONFIG_HOME") ?? join(where.home, ".config");
  const path = join(dir, "herdr-core", "config.toml");
  const source = readConfig(where, path);
  if (source === undefined) return {};
  const parsed = parseToml(path, source);
  const socket = isRaw(parsed) ? parsed["socket"] : undefined;
  const wait = isRaw(parsed) ? parsed["wait_timeout"] : undefined;
  if (socket !== undefined && typeof socket !== "string") {
    throw new DoritermError(
      "hc_config",
      `${path}: socket must be a path`,
      'write it as socket = "/path/to/hc.sock", or remove the line',
    );
  }
  if (wait !== undefined && (typeof wait !== "number" || !Number.isFinite(wait))) {
    throw new DoritermError(
      "hc_config",
      `${path}: wait_timeout must be finite seconds`,
      "write it as wait_timeout = 180, or remove the line",
    );
  }
  return {
    ...(socket === undefined || socket === "" ? {} : { socket: socketFrom(where, path, socket) }),
    // hc reads a negative number of seconds as 0.
    ...(wait === undefined ? {} : { waitTimeout: Math.max(wait, 0) }),
  };
};

/**
 * Where the core listens: the explicit option, then HC_SOCKET, then `socket` in hc's
 * config.toml, then the session socket under XDG_RUNTIME_DIR, /run/user/<uid> or the state dir.
 * HC_SOCKET and the config's socket belong to the default session: an explicit session skips them.
 * A core that restarts takes its socket away, and leaves the folder: that still names its place.
 */
export const hcSocketPath = (
  options: HcOptions = {},
  where: HcWhere = processWhere(),
  config: () => HcConfig = () => hcConfig(where),
): string => {
  if (options.socket !== undefined && options.socket !== "") return options.socket;
  const chosen = options.session === "" ? undefined : options.session;
  if (chosen === undefined) {
    const given = setting(where.env, "HC_SOCKET") ?? config().socket;
    if (given !== undefined) return given;
  }
  const session = chosen ?? setting(where.env, "HC_SESSION") ?? "default";
  const stateHome = setting(where.env, "XDG_STATE_HOME") ?? join(where.home, ".local", "state");
  const stateSocket = join(stateHome, "herdr-core", session, `${session}.sock`);
  const runtime = [
    setting(where.env, "XDG_RUNTIME_DIR"),
    where.uid === undefined ? undefined : `/run/user/${where.uid}`,
  ].flatMap((dir) => (dir === undefined ? [] : [join(dir, "herdr-core", `${session}.sock`)]));
  return (
    [...runtime, stateSocket].find((path) => where.exists(path)) ??
    runtime.find((path) => where.exists(dirname(path))) ??
    stateSocket
  );
};
