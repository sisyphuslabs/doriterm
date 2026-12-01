import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { SOCKET_DEPTH, SOCKET_PATH_MAX, socketSafeBase } from "./short-tmp.ts";

/** Set by `pinRunDir` in a Playwright runner to the run's own dir; its workers and web servers inherit it. */
export const E2E_RUN_DIR = "DORIFACE_E2E_RUN_DIR";

const STOP_LEFT = fileURLToPath(new URL("./stop-left.ts", import.meta.url));

/** In a run's dir: the pid of the process whose teardown removes the dir. */
const OWNER_FILE = "run-owner.json";

const hasCode = (error: unknown, ...codes: readonly string[]): boolean =>
  error instanceof Error && "code" in error && typeof error.code === "string" && codes.includes(error.code);

/** Whether a process with this pid exists: a pid reused by another process reads as alive, which keeps a dir, never reaps one. */
function exists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !hasCode(error, "ESRCH");
  }
}

/**
 * Makes a test run's own dir, owned by this process, under the socket-safe base (#509). A $TMPDIR too deep for the
 * sockets nested in a run sends the run's files to /tmp instead, which says so once.
 */
export function makeRunDir(prefix: string, chosen?: string): string {
  const base = chosen ?? socketSafeBase();
  if (chosen === undefined && base !== tmpdir()) {
    console.warn(
      `$TMPDIR ${tmpdir()} is too deep for the sockets a test run nests in it, so this run keeps its files in ${base}; ` +
        `a $TMPDIR of at most ${SOCKET_PATH_MAX - SOCKET_DEPTH} bytes keeps them there (#3245)`,
    );
  }
  // Resolved, since a process is seen holding resolved paths (macOS: /var and /tmp are links into /private).
  const dir = realpathSync(mkdtempSync(join(base, prefix)));
  writeFileSync(join(dir, OWNER_FILE), JSON.stringify({ pid: process.pid }));
  return dir;
}

/** The pid that owns a run's dir, or none for a dir that is not a run's. */
function ownerOf(dir: string): number | undefined {
  try {
    const { pid } = JSON.parse(readFileSync(join(dir, OWNER_FILE), "utf8")) as { pid?: unknown };
    return typeof pid === "number" ? pid : undefined;
  } catch (error) {
    if (hasCode(error, "ENOENT", "ENOTDIR", "EACCES")) return undefined;
    throw error;
  }
}

/**
 * Removes the dirs under `base` of runs killed before their teardown (#3245), whose owner is gone, after stopping the hc
 * processes still holding files in them; returns those dirs. A dir made before owners were recorded is left alone.
 */
export async function reapDeadRuns(base: string): Promise<string[]> {
  const reaped: string[] = [];
  for (const name of readdirSync(base)) {
    const dir = join(base, name);
    const owner = ownerOf(dir);
    if (owner === undefined || exists(owner)) continue;
    // oxlint-disable-next-line no-await-in-loop -- one dead run at a time, its processes stopped before its dir goes
    await stopLeftUnder(dir);
    rmSync(dir, { recursive: true, force: true });
    reaped.push(dir);
  }
  return reaped;
}

/** An hc process a run left, as `stop-left.ts` stopped it: its pid, arguments and the file it held. */
export interface LeftProcess {
  readonly pid: number;
  readonly command: string;
  readonly where: string;
}

/**
 * Waits up to `waitMs` for the hc processes holding files under `dir` to exit, then stops those still running and
 * returns them. It runs the host tests' guard (#232) in `bun`, so it works from a Playwright runner or worker, which
 * run on Node. With no process scan on this platform (Windows) it finds none.
 */
export async function stopLeftUnder(dir: string, waitMs = 0): Promise<LeftProcess[]> {
  if (process.platform !== "linux" && process.platform !== "darwin") return [];
  const { stdout } = await promisify(execFile)("bun", [STOP_LEFT, dir, String(waitMs)], { encoding: "utf8" });
  return JSON.parse(stdout) as LeftProcess[];
}

/**
 * Gives this Playwright run a $TMPDIR of its own, as `bun run test` gives the unit run (#232): every scratch session,
 * host and app the run starts keeps its files under it, so the run's teardown (`sweepRunDir`) finds any hc process the
 * run left, a core launchd started on macOS included (#470). The runner makes the dir; a worker, whose environment is
 * the runner's, gets the same one. It must run before anything reads `tmpdir()`.
 */
export function pinRunDir(prefix: string): string {
  const pinned = process.env[E2E_RUN_DIR];
  if (pinned !== undefined && pinned !== "") return pinned;
  const dir = makeRunDir(prefix);
  process.env[E2E_RUN_DIR] = dir;
  process.env["TMPDIR"] = dir;
  return dir;
}

/**
 * Stops every hc process holding a file under the run's dir, removes the dir, and returns those processes as
 * "pid N: arguments (the file it held)", never an environment; empty when the run left none. Then reaps the dirs beside
 * it of runs killed before this teardown of theirs (reapDeadRuns).
 */
export async function sweepRunDir(dir = process.env[E2E_RUN_DIR]): Promise<string[]> {
  if (dir === undefined || dir === "") return [];
  const left = await stopLeftUnder(dir);
  rmSync(dir, { recursive: true, force: true });
  await reapDeadRuns(dirname(dir));
  return left.map(({ pid, command, where }) => `pid ${pid}: ${command} (${where})`);
}
