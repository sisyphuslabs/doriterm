import { join } from "node:path";

export const CONTROL_SOCKET_NAME = "host.sock";

/**
 * `doriface-host control-request <state dir>`, started by the desktop app on Windows, where its Node cannot open this
 * socket (#5370): one request line on stdin, the running host's reply on stdout.
 */
export const CONTROL_REQUEST = "control-request";

/** What `control-request` prints instead of a reply when no host listens. */
export const NO_HOST_LINE = '{"noHost":true}';

/** The control socket in a host's state folder: how the desktop app and the host's commands reach a running host. */
export const controlSocketPath = (stateDir: string): string => join(stateDir, CONTROL_SOCKET_NAME);

/** The longest Unix socket path a system accepts, with the system's name in a message; Windows uses a named pipe. */
const LIMITS: Readonly<Record<string, { readonly system: string; readonly limit: number }>> = {
  darwin: { system: "macOS", limit: 104 },
  linux: { system: "Linux", limit: 107 },
};

/** The longest control socket path on `platform`, or undefined where the socket is not a path of this kind (Windows). */
export const controlSocketPathLimit = (platform: NodeJS.Platform | string = process.platform): number | undefined =>
  LIMITS[platform]?.limit;

export interface ControlSocketPathProblem {
  readonly path: string;
  readonly length: number;
  readonly limit: number;
  /** Why the socket cannot be used: a path longer than the system accepts. */
  readonly cause: string;
  /** What to do about it. */
  readonly remedy: string;
  /** The cause and the remedy as one sentence: what the host logs and what the app shows. */
  readonly message: string;
}

/**
 * Why this state folder's control socket cannot be used, or undefined when it can. macOS accepts a Unix socket path of
 * up to 104 bytes and Linux up to 107; longer, the app's Node connect fails with EINVAL while the host may still listen,
 * so the app and the host name the same limit and remedy (#5390).
 */
export function controlSocketPathProblem(
  stateDir: string,
  platform: NodeJS.Platform | string = process.platform,
): ControlSocketPathProblem | undefined {
  const system = LIMITS[platform];
  if (system === undefined) return undefined;
  const path = controlSocketPath(stateDir);
  const length = Buffer.byteLength(path, "utf8");
  if (length <= system.limit) return undefined;
  const cause = `The folder for this computer's state has too long a path (${length} characters; ${system.system} allows ${system.limit} for the socket in it).`;
  const remedy = "Set DORIFACE_HOST_STATE_DIR to a shorter one.";
  return { path, length, limit: system.limit, cause, remedy, message: `${cause} ${remedy}` };
}

/** The system's name for why a connect failed. */
export const connectCode = (error: unknown): unknown => Reflect.get(Object(error), "code");

/**
 * Whether a connect that failed with `code` means that no host listens: there is no socket file, or only the one a host
 * left that did not stop by itself. Any other code says nothing about the host; EAGAIN even says that one listens and has
 * more callers waiting than fit (#5729).
 */
export const nobodyListens = (code: unknown): boolean => code === "ENOENT" || code === "ECONNREFUSED";
