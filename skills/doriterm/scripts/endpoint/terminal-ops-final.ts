// A recording whose program ended answers from its final snapshot. Writes and kills to it answer
// as bunshin's handlers-terminal-store.ts answers them for a handle whose process completed.
import { readFinalFrame } from "./pty/snapshot.ts";
import type { TerminalFrame } from "./pty/frame.ts";
import type { Roots } from "./pty/paths.ts";
import type { FrameRequest } from "./pty/session.ts";

const missing = (error: unknown): boolean =>
  error instanceof Error && "code" in error && error.code === "ENOENT";

/** The frame from a session's final snapshot (of the start named, if any), or `undefined` when it left none. */
export const finalFrame = (
  roots: Roots,
  session: string,
  request: FrameRequest,
  start?: string,
): TerminalFrame | undefined => {
  try {
    return readFinalFrame(roots, session, request, start);
  } catch (error) {
    if (missing(error)) return undefined;
    throw error;
  }
};

// store.write: the bytes go to a process that has exited, the wait returns at once because the
// entry is no longer running, and the frame is read from the cursor given.
export const finishedWrite = (
  roots: Roots,
  session: string,
  lastSeq: number | undefined,
): TerminalFrame | undefined =>
  finalFrame(roots, session, lastSeq === undefined ? {} : { lastSeq });

// store.kill: the kill of an exited process changes nothing and answers without a lifecycle.
export const finishedKill = (roots: Roots, session: string) =>
  finalFrame(roots, session, {}) === undefined
    ? undefined
    : ({ handleId: session, state: "task-failed", reason: "killed" } as const);
