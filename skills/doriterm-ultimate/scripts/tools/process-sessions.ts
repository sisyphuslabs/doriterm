// Which live processes are in a session, for the test gate. Linux reads /proc. macOS lists pids
// with ps and asks libc for each one's session, because its ps prints 0 for `sess`.
import { dlopen, FFIType } from "bun:ffi";
import { readdirSync, readFileSync } from "node:fs";

/** The pids `ps -axo pid=` printed. A ps that failed is an error: an empty list would pass the gate. */
export const pidsFromPs = (code: number, listing: string, problem: string): number[] => {
  if (code !== 0) {
    throw new Error(`ps exited ${code}, so the session check cannot run: ${problem.trim()}`);
  }
  return listing
    .split("\n")
    .map((row) => Number(row.trim()))
    .filter((pid) => Number.isInteger(pid) && pid > 0);
};

/** The session id in a /proc/<pid>/stat line; the command name may hold spaces and brackets. */
export const sessionFromStat = (stat: string): number | undefined => {
  // After the name: state, parent, group, session.
  const session = Number(
    stat
      .slice(stat.lastIndexOf(")") + 1)
      .trim()
      .split(/\s+/)[3],
  );
  return Number.isInteger(session) ? session : undefined;
};

const endedMeanwhile = (error: unknown): boolean =>
  error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ESRCH");

const onLinux = (session: number): number[] =>
  readdirSync("/proc").flatMap((name) => {
    const pid = Number(name);
    if (!Number.isInteger(pid) || pid === session) return [];
    try {
      return sessionFromStat(readFileSync(`/proc/${pid}/stat`, "utf8")) === session ? [pid] : [];
    } catch (error) {
      // A process that ended between the listing and the read is not left over.
      if (endedMeanwhile(error)) return [];
      throw error;
    }
  });

const onMac = async (session: number): Promise<number[]> => {
  const ps = Bun.spawn(["ps", "-axo", "pid="], { stdout: "pipe", stderr: "pipe" });
  const [listing, problem, code] = await Promise.all([
    new Response(ps.stdout).text(),
    new Response(ps.stderr).text(),
    ps.exited,
  ]);
  const libc = dlopen("libc.dylib", { getsid: { args: [FFIType.i32], returns: FFIType.i32 } });
  try {
    return pidsFromPs(code, listing, problem).filter(
      (pid) => pid !== session && libc.symbols.getsid(pid) === session,
    );
  } finally {
    libc.close();
  }
};

/** The live processes in `session`, its leader left out. */
export const inSession = (session: number): Promise<number[]> =>
  process.platform === "linux" ? Promise.resolve(onLinux(session)) : onMac(session);
