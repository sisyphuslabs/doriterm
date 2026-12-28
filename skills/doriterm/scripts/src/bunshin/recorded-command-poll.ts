// One consumer's read from its own cursor, with bunshin's replay-gap resync
// (packages/machine-sdk/src/command-handle.ts, poll and pollOnce).
import { type Core, hasExited, lifecycleArgs, type Reader } from "./recorded-command-core.ts";
import { replayGapRetainedFrom, translate } from "./recorded-command-failure.ts";
import { type CommandState, parseTerminalResult, type TerminalResult } from "./terminal-wire.ts";

/** A poll asks the machine to hold its answer; the protocol caps that hold at 10 s. */
export const STATUS_YIELD_MS = 250;
export const WAIT_YIELD_MS = 10_000;
/** A firehose can outrun the retained window again while a resync round-trips; bound the chase. */
export const MAX_GAP_RESYNCS = 5;

export type WaitPoll = { readonly until: readonly CommandState[]; readonly deadline: number };

/** One poll's frame plus the bytes this poll had to skip; the caller owns the tally. */
type PolledFrame = { readonly frame: TerminalResult; readonly omittedBytes: number };

export const gapMarker = (omittedBytes: number): string =>
  `\n[bunshin: ${omittedBytes} bytes of output were not retained by the agent]\n`;

const withGap = (frame: TerminalResult, omittedBytes: number): PolledFrame =>
  omittedBytes <= 0
    ? { frame, omittedBytes: 0 }
    : { frame: { ...frame, output: gapMarker(omittedBytes) + frame.output }, omittedBytes };

/** True when a kill this handle sent has been confirmed, after any kill in flight settles. */
export const killWon = async (core: Core): Promise<boolean> => {
  const pending = core.killing;
  if (pending !== undefined) await pending.catch(() => undefined);
  return core.killed;
};

const pollOnce = async (
  core: Core,
  lastSeq: number,
  yieldMs: number,
  wait?: WaitPoll,
): Promise<TerminalResult | undefined> => {
  const remaining =
    wait === undefined ? Number.POSITIVE_INFINITY : wait.deadline - core.clock.now();
  if (remaining < STATUS_YIELD_MS) {
    if (remaining > 0) await core.clock.sleep(remaining);
    return core.killed ? undefined : { ...core.latest, output: "", lastSeq };
  }
  const frame = parseTerminalResult(
    await core.ops.wait_for_command({
      handle_id: core.handleId,
      yield_ms: Math.floor(Math.min(yieldMs, remaining)),
      last_seq: lastSeq,
      ...lifecycleArgs(core),
      ...(core.supportsLifecycle && wait !== undefined ? { until: wait.until } : {}),
    }),
    "wait_for_command result",
  );
  if (await killWon(core)) return undefined;
  core.latest = frame;
  return frame;
};

/**
 * When the machine already dropped the bytes at `lastSeq`, the poll resumes at the offset it still
 * retains and reports the hole on the frame: the process still runs, so the handle is not lost.
 * Undefined means this handle's own kill won.
 */
const poll = async (
  core: Core,
  lastSeq: number,
  yieldMs: number,
  wait?: WaitPoll,
): Promise<PolledFrame | undefined> => {
  let cursor = lastSeq;
  let yieldFor = yieldMs;
  for (let resyncs = 0; ; resyncs += 1) {
    try {
      const frame = await pollOnce(core, cursor, yieldFor, wait);
      if (frame === undefined) return undefined;
      return withGap(frame, cursor - lastSeq);
    } catch (error) {
      if (await killWon(core)) return undefined;
      const retainedFrom = replayGapRetainedFrom(error);
      if (retainedFrom === undefined || retainedFrom <= cursor || resyncs >= MAX_GAP_RESYNCS)
        throw translate(core, error);
      cursor = retainedFrom;
      // The retained bytes already exist; do not hold the response open for them.
      yieldFor = STATUS_YIELD_MS;
    }
  }
};

/**
 * What `reader` has not handed out yet, after one poll; the reader then stands behind it. A
 * command that ended in its first frame has said everything, so the machine is not asked again.
 */
export const read = async (
  core: Core,
  reader: Reader,
  yieldMs: number,
  wait?: WaitPoll,
): Promise<TerminalResult | undefined> => {
  const polled = hasExited(core.initial)
    ? { frame: { ...core.initial, output: "" }, omittedBytes: 0 }
    : await poll(core, reader.cursor, yieldMs, wait);
  if (polled === undefined) return undefined;
  const output = reader.unread + polled.frame.output;
  reader.unread = "";
  reader.cursor = polled.frame.lastSeq;
  reader.omitted += polled.omittedBytes;
  core.lastRead = { unread: "", cursor: reader.cursor };
  return { ...polled.frame, output };
};
