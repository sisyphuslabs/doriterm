// Waiting for a long job started with box.spawn: its exit, its exit code and its last lines. It
// replaces nohup, pgrep and sleep loops. `bun long-job.ts wait <address>` is the
// waiting half as a program: run it in the background under a monitor, so no eval cell holds the
// wait past its own budget. It prints one line, `JOB_END {json}`, and exits 0 once the job has
// ended, whatever the job's own code (that is `exitCode` in the line), or 1 when the wait ended
// with the job still live.
import { connect, type TerminalHandle } from "../sdk.ts";

export type JobEnd = {
  readonly address: string;
  /** Why the last wait ended: `exit`, or another reason hc gives (`blocked`, `error`). */
  readonly reason: string;
  readonly state: string;
  readonly exitCode: number | undefined;
  readonly tail: string;
};

export type WaitOptions = {
  /** Seconds each wait may block before hc checks in; the next wait starts at once. */
  readonly checkInSeconds?: number;
  /** How many lines of output to keep in `tail`. */
  readonly lines?: number;
};

/** A wait that ended though the job goes on: a check-in, or a message to whoever waits. */
const goesOn = (outcome: { readonly reason: string }): boolean =>
  outcome.reason === "timeout" || outcome.reason === "message";

/** Blocks in hc's own wait, check-in after check-in, until the job is no longer running. */
export const waitForExit = async (
  term: TerminalHandle,
  options: WaitOptions = {},
): Promise<JobEnd> => {
  let outcome = await term.wait({ timeoutSeconds: options.checkInSeconds ?? 120 });
  while (goesOn(outcome)) {
    outcome = await term.wait({ timeoutSeconds: options.checkInSeconds ?? 120 });
  }
  const row = await term.get();
  const lines = options.lines ?? 20;
  // read(n) is the screen's text, blank rows trimmed, plus n lines of history above it.
  const shown = (await term.read(lines)).trimEnd().split("\n");
  return {
    address: term.address,
    reason: outcome.reason,
    state: row.state,
    exitCode: row.exitCode ?? outcome.exitCode,
    tail: shown.slice(-lines).join("\n"),
  };
};

/** The `wait` program's line and its own exit code: 0 once the job has ended, 1 while it is live. */
export const waitProgram = async (
  term: TerminalHandle,
): Promise<{ readonly line: string; readonly exitCode: number }> => {
  const end = await waitForExit(term);
  return { line: `JOB_END ${JSON.stringify(end)}`, exitCode: end.state === "finished" ? 0 : 1 };
};

if (import.meta.main) {
  const [verb, address] = process.argv.slice(2);
  if (verb !== "wait" || address === undefined) {
    console.error("usage: bun long-job.ts wait <terminal address>");
    process.exit(2);
  }
  const dt = connect();
  try {
    const report = await waitProgram(dt.terminal(address));
    console.log(report.line);
    process.exitCode = report.exitCode;
  } finally {
    await dt.close();
  }
}
