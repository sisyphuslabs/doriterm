// Is a pid alive on a machine, since when, and what is it: one `ps` call that reads the same on
// macOS and Linux. `etime` is the one elapsed-time column both have (Linux's `etimes` is absent
// on macOS), so it is parsed here. No `pgrep -f`, so nothing can match its own command line.
import type { Machine } from "../sdk.ts";
import { DoritermError } from "../src/errors.ts";

export type ProcessInfo =
  | { readonly alive: false }
  | { readonly alive: true; readonly elapsedSeconds: number; readonly command: string };

/** `[[dd-]hh:]mm:ss`, as `ps -o etime` prints it, in seconds. */
export const etimeSeconds = (etime: string): number => {
  const match = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(etime.trim());
  if (match === null)
    throw new DoritermError(
      "bad_reply",
      `not a ps etime: ${etime}`,
      "ps printed an elapsed time this parser does not read; report it with the line",
    );
  const [, days = "0", hours = "0", minutes = "0", seconds = "0"] = match;
  return ((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(seconds);
};

export const processInfo = async (box: Machine, pid: number): Promise<ProcessInfo> => {
  if (!Number.isInteger(pid) || pid <= 0) {
    throw new DoritermError("usage", `not a pid: ${String(pid)}`, "pass a whole number above 0");
  }
  const result = await box.exec('ps -o etime= -o command= -p "$PID"', {
    env: { PID: String(pid) },
    timeoutSeconds: 15,
  });
  const line = result.stdout.split("\n").find((each) => each.trim() !== "");
  if (result.timedOut)
    throw new DoritermError(
      "bad_reply",
      `ps on ${box.name} timed out`,
      "the machine is slow to answer; check its load, then retry",
    );
  // ps exits 1 with no row when the pid is gone, on both systems.
  if (line === undefined) {
    if (result.exitCode === 1) return { alive: false };
    throw new DoritermError(
      "bad_reply",
      `ps on ${box.name}: exit ${String(result.exitCode)}: ${result.stderr}`,
      "the stderr in the message says why ps failed",
    );
  }
  const [etime = "", ...command] = line.trim().split(/\s+/);
  return { alive: true, elapsedSeconds: etimeSeconds(etime), command: command.join(" ") };
};
