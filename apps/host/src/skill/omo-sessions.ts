import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  processBootAtMs,
  processRunning,
  processStartedAtMs as readProcessStartedAtMs,
} from "../resume/process-facts.ts";
import { isRecord } from "../state/files.ts";

/** How far apart a recorded and an observed process start may be and still be the same process (omo's own tolerance). */
export const PROCESS_START_TOLERANCE_MS = 3_000;

/** The OS answers the holder check asks about a pid. Tests may replace one; the defaults use this host's process probes. */
export interface OmoSessionProbe {
  readonly bootAtMs: () => Promise<number>;
  readonly startedAtMs: (pid: number) => Promise<number | undefined>;
  readonly running: (pid: number) => Promise<boolean>;
}

const DEFAULT_PROBE: OmoSessionProbe = {
  bootAtMs: () => processBootAtMs(),
  startedAtMs: (pid) => readProcessStartedAtMs(pid),
  running: (pid) => processRunning(pid),
};

/** The identity fields an omo holder record carries; the rest of the record is the session's own. */
interface HolderRecord {
  readonly pid: number;
  readonly bootAtMs: number;
  readonly processStartedAtMs: number;
}

const HOLDER_FILE = /^(\d+)\.json$/;

function filePid(name: string): number | undefined {
  const pid = Number(HOLDER_FILE.exec(name)?.[1]);
  return Number.isSafeInteger(pid) && pid > 0 ? pid : undefined;
}

function holderRecord(text: string): HolderRecord | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  const { pid, bootAtMs, processStartedAtMs } = value;
  if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0) return undefined;
  if (typeof bootAtMs !== "number" || !Number.isFinite(bootAtMs)) return undefined;
  if (typeof processStartedAtMs !== "number" || !Number.isFinite(processStartedAtMs)) return undefined;
  return { pid, bootAtMs, processStartedAtMs };
}

/** Entry names of a directory, or none when it is absent or cannot be read. */
async function names(dir: string): Promise<readonly string[]> {
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
}

async function readHolder(path: string): Promise<HolderRecord | undefined> {
  try {
    return holderRecord(await readFile(path, "utf8"));
  } catch {
    return undefined;
  }
}

/** Tests the items one after another and settles true on the first that does; stops there, never starting the rest. */
async function anySequential<T>(items: readonly T[], test: (item: T) => Promise<boolean>, index = 0): Promise<boolean> {
  const item = items[index];
  if (item === undefined) return false;
  if (await test(item)) return true;
  return anySequential(items, test, index + 1);
}

/** The same, with up to `width` tests in flight so thousands of old folders are listed through the fs thread pool. */
async function anyConcurrent<T>(
  items: readonly T[],
  width: number,
  test: (item: T) => Promise<boolean>,
): Promise<boolean> {
  let next = 0;
  let found = false;
  const worker = async (): Promise<void> => {
    if (found) return;
    const item = items[next];
    next += 1;
    if (item === undefined) return;
    if (await test(item)) {
      found = true;
      return;
    }
    return worker();
  };
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, () => worker()));
  return found;
}

/** Old session folders are listed a few at a time, and stop once an open session is found. */
const SCAN_WIDTH = 8;

/**
 * Holder records carry no boot id. A clock step moves a process's start on some platforms and only the boot instant on
 * others, so the same process matches by absolute start (3 s, same pid) or by start relative to boot (3 s); either one
 * is enough, and an indistinguishable other boot counts open (a dead pid is still closed) rather than missing a session.
 */
function startsSameProcess(started: number, boot: number, record: HolderRecord): boolean {
  return (
    Math.abs(started - record.processStartedAtMs) <= PROCESS_START_TOLERANCE_MS ||
    Math.abs(started - boot - (record.processStartedAtMs - record.bootAtMs)) <= PROCESS_START_TOLERANCE_MS
  );
}

/**
 * Whether an omo session is open for the agent directory `agentDir`: a holder record under
 * `<agentDir>/sessions/<project>/session-holders/<session>/<pid>.json` names a running process whose start matches
 * absolutely (3 s) or relative to boot (3 s). A living pid whose start cannot be read counts as open; an unreadable or
 * malformed record does not. Read-only: nothing in omo's folders is changed. Only sessions inside this agent directory
 * are seen: `--no-session` and a session directory elsewhere are not.
 */
export async function omoSessionOpen(agentDir: string, probe: Partial<OmoSessionProbe> = {}): Promise<boolean> {
  const { bootAtMs, startedAtMs, running } = { ...DEFAULT_PROBE, ...probe };
  let boot: Promise<number> | undefined;
  const bootInstant = (): Promise<number> => (boot ??= bootAtMs());
  const holds = async (path: string, name: string): Promise<boolean> => {
    const namedPid = filePid(name);
    if (namedPid !== undefined && !(await running(namedPid))) return false;
    const record = await readHolder(path);
    if (record === undefined) return false;
    if (record.pid !== namedPid && !(await running(record.pid))) return false;
    const started = await startedAtMs(record.pid).catch(() => undefined);
    if (started !== undefined) return startsSameProcess(started, await bootInstant(), record);
    // A living pid whose start could not be read is taken as the same process, unless it ended meanwhile.
    return running(record.pid);
  };
  const projects = await names(join(agentDir, "sessions"));
  return anyConcurrent(projects, SCAN_WIDTH, async (project) => {
    const root = join(agentDir, "sessions", project, "session-holders");
    return anyConcurrent(await names(root), SCAN_WIDTH, async (session) => {
      const dir = join(root, session);
      const files = (await names(dir)).filter((name) => name.endsWith(".json"));
      return anySequential(files, (name) => holds(join(dir, name), name));
    });
  });
}
