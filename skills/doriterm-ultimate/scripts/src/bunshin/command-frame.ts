import type { CommandState, CommandStatus } from "./command-types.ts";

export type Seen = {
  readonly state: CommandState;
  readonly exitCode: number | undefined;
  readonly text: string;
  readonly whole: boolean;
};

/**
 * One read, kept the way bunshin keeps a frame: what it showed, the output it handed out to the
 * cursor that made it, and where that cursor then stood.
 */
export type Frame = {
  readonly seen: Seen;
  readonly output: string;
  readonly delivered: string;
  readonly position: number;
  readonly elapsedMs: number;
};

export const ended = (state: CommandState): boolean => state !== "running";

export const startFrame: Frame = {
  seen: { state: "running", exitCode: undefined, text: "", whole: true },
  output: "",
  delivered: "",
  position: 0,
  elapsedMs: 0,
};

export const statusOf = (frame: Frame, omitted: number): CommandStatus => {
  const { seen } = frame;
  const done = ended(seen.state);
  return {
    state: seen.state,
    lifecycle: { state: seen.state, stdinOpen: !done, outputClosed: done },
    ...(seen.exitCode === undefined ? {} : { exitCode: seen.exitCode }),
    elapsedMs: frame.elapsedMs,
    output: frame.output,
    truncated: omitted > 0,
    omittedBytes: omitted,
    totalBytes: frame.position,
    lastSeq: frame.position,
  };
};

/** bunshin's `killedSnapshot`: the latest frame, marked killed. */
export const killedStatus = (frame: Frame, omitted: number): CommandStatus => ({
  ...statusOf(frame, omitted),
  state: "killed",
  lifecycle: { state: "killed", stdinOpen: false, outputClosed: true },
});
