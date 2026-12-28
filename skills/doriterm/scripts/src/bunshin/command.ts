import { hasCode } from "../errors.ts";
import { checkUntil, lostIfGone, type Guard } from "./command-guard.ts";
import { stdinWriter } from "./command-stdin.ts";
import {
  ended,
  killedStatus,
  startFrame,
  statusOf,
  type Frame,
  type Seen,
} from "./command-frame.ts";
import { advance, cursorAt, windowOf, type Cursor } from "./command-output.ts";
import { CommandHandleLostError, CommandKilledError } from "./errors.ts";
import { inTurns } from "./in-turn.ts";
import { abortReason, untilAborted, type Remote } from "./remote.ts";
import { waitLimitMs } from "./wait-limit.ts";
import type {
  CommandExit,
  CommandStatus,
  CommandWaitOptions,
  CommandWaitResult,
} from "./command-types.ts";

export type {
  CommandExit,
  CommandState,
  CommandStatus,
  CommandWaitOptions,
  CommandWaitResult,
  CommandWriteResult,
  SpawnOptions,
  TerminalLifecycle,
} from "./command-types.ts";

const HISTORY_LINES = 10_000;
const WAIT_SLICE_SECONDS = 170;
const POLL_SECONDS = 1;

/** Who started the terminal: this client (with the marker it printed first) or someone else. */
export type Origin = { readonly guard: Guard; readonly mark?: string };

export const commandHandle = (
  remote: Remote,
  handleId: string,
  startedAtMs: number,
  now: () => number,
  origin: Origin,
) => {
  const { guard, mark } = origin;
  const spawned = mark !== undefined;
  const { hc } = remote;
  const target = { terminal: handleId };
  // Each call keeps its own cursor, as bunshin's handle does: status() one for the handle's life,
  // wait() and output() one from the start, wait({until}) one from where the latest read ended.
  // `latest` is the last read any call made (bunshin's `this.latest`); a handle for a terminal
  // this client did not start has none until it reads.
  const statusCursor = cursorAt();
  let latest: Frame | undefined = spawned ? startFrame : undefined;
  let cachedStatus: CommandStatus | undefined;
  let statusEnd: CommandStatus | undefined;
  let killed = false;
  let final: Seen | undefined;
  // One read-and-advance at a time: an older read landing last would hand out text again.
  const inTurn = inTurns();
  // hc takes fractions of a second; a terminal our own kill removed is not lost but killed.
  const waitSlice = (seconds: number) =>
    untilAborted(
      remote.signal,
      hc.terminal.wait({ ...target, timeout: seconds }).catch((error: unknown) => {
        if (!(killed && hasCode(error, "not_found"))) lostIfGone(handleId)(error);
      }),
    );
  // A handle of a fanout-bound machine refuses new calls once its target's deadline passed.
  const refuse = (): void => {
    if (remote.signal?.aborted === true) throw abortReason(remote.signal);
  };

  const look = async (): Promise<Seen> => {
    if (final !== undefined) return final;
    try {
      // The read comes after a get that saw the end, so a final read holds the last output.
      const terminal = await hc.terminal.get(target);
      const read = await hc.terminal.read({ ...target, lines: HISTORY_LINES });
      const live = terminal.state === "live";
      const state = live ? "running" : killed || terminal.reason === "killed" ? "killed" : "exited";
      return {
        state,
        exitCode: terminal.exit_code ?? undefined,
        ...windowOf(read.text, mark, !live),
      };
    } catch (error) {
      if (!hasCode(error, "not_found")) throw error;
      const text = latest?.delivered ?? "";
      return { state: killed ? "killed" : "lost", exitCode: undefined, text, whole: false };
    }
  };

  // Only a terminal this client started is removed: another's record and exit code are its own.
  const settle = async (seen: Seen): Promise<void> => {
    if (final !== undefined || !ended(seen.state)) return;
    final = seen;
    if (seen.state === "lost" || !spawned) return;
    await hc.terminal.rm(target).catch((error: unknown) => {
      if (!hasCode(error, "not_found")) throw error;
    });
  };

  const observe = (cursor: Cursor) =>
    inTurn(async () => {
      const seen = await look();
      await settle(seen);
      const output = advance(cursor, seen.text, seen.whole);
      const frame: Frame = {
        seen,
        output,
        delivered: cursor.delivered,
        position: cursor.position,
        elapsedMs: now() - startedAtMs,
      };
      latest = frame;
      return frame;
    });

  // As bunshin: once status() has answered the end, it answers that again without reading.
  let answered = "";
  const read = async (): Promise<CommandStatus> => {
    const known = cachedStatus ?? statusEnd;
    if (known !== undefined) return known;
    const status = statusOf(await observe(statusCursor), statusCursor.omitted);
    answered = status.output;
    if (ended(status.state)) statusEnd = status;
    return status;
  };
  const status = async (): Promise<CommandStatus> => {
    refuse();
    return read();
  };

  const waitExit = async (): Promise<CommandExit> => {
    refuse();
    const cursor = cursorAt();
    let output = "";
    for (;;) {
      const { seen, output: fresh } = await observe(cursor);
      output += fresh;
      if (!ended(seen.state)) {
        await waitSlice(WAIT_SLICE_SECONDS);
        continue;
      }
      if (seen.state === "killed") throw new CommandKilledError(handleId);
      if (seen.state === "lost") throw new CommandHandleLostError(handleId);
      return {
        exitCode: seen.exitCode ?? -1,
        output,
        durationMs: now() - startedAtMs,
        truncated: cursor.omitted > 0,
        omittedBytes: cursor.omitted,
      };
    }
  };

  const waitUntil = async (options: CommandWaitOptions): Promise<CommandWaitResult> => {
    refuse();
    const limit = waitLimitMs(options);
    checkUntil(options.until);
    const deadline = limit === undefined ? Number.POSITIVE_INFINITY : now() + limit;
    // bunshin answers from what it already has when that matches or has ended.
    const known = cachedStatus ?? (latest === undefined ? undefined : statusOf(latest, 0));
    if (known !== undefined && options.until.includes(known.state))
      return { status: known, matched: true, reason: "matched" };
    if (known !== undefined && ended(known.state))
      return { status: known, matched: false, reason: "terminal" };
    const cursor = cursorAt(latest?.delivered, latest?.position);
    // A wait may look several times; the frame it answers holds what every look added, or a
    // look that saw nothing new would drop what an earlier one saw.
    let gathered = "";
    for (;;) {
      const frame = await observe(cursor);
      gathered += frame.output;
      const current = { ...statusOf(frame, cursor.omitted), output: gathered };
      if (options.until.includes(current.state))
        return { status: current, matched: true, reason: "matched" };
      if (ended(current.state)) return { status: current, matched: false, reason: "terminal" };
      const left = deadline - now();
      if (left <= 0) return { status: current, matched: false, reason: "timeout" };
      await waitSlice(Math.min(WAIT_SLICE_SECONDS, left / 1000));
    }
  };

  function wait(): Promise<CommandExit>;
  function wait(options: CommandWaitOptions): Promise<CommandWaitResult>;
  function wait(options?: CommandWaitOptions): Promise<CommandExit | CommandWaitResult> {
    return options === undefined ? waitExit() : waitUntil(options);
  }

  const write = stdinWriter({
    hc,
    handleId,
    guard,
    killed: () => killed,
    refuse,
    waitSlice,
    markNow: async () => {
      const cursor = cursorAt();
      await observe(cursor);
      return cursor;
    },
    readPast: async (cursor) => {
      const frame = await observe(cursor);
      return { status: statusOf(frame, statusCursor.omitted), running: !ended(frame.seen.state) };
    },
  });

  const handle = {
    handleId,
    status,
    wait,
    write,
    async *output(): AsyncGenerator<string, void, void> {
      refuse();
      const cursor = cursorAt();
      for (;;) {
        if (killed) return;
        const { seen, output: fresh } = await observe(cursor);
        if (fresh !== "") yield fresh;
        if (ended(seen.state)) return;
        await waitSlice(POLL_SECONDS);
      }
    },
    kill: async (): Promise<void> => {
      refuse();
      if (cachedStatus !== undefined) return;
      await guard("kill");
      await hc.terminal.kill(target).catch((error: unknown) => {
        if (!hasCode(error, "not_found") && !hasCode(error, "finished")) throw error;
      });
      killed = true;
      const seen = await look();
      await settle(seen);
      if (cachedStatus !== undefined) return;
      // As bunshin, what status() answered last, and with it what it has not answered yet.
      const output = answered + advance(statusCursor, seen.text, seen.whole);
      const { delivered, position } = statusCursor;
      const last = { ...(latest ?? startFrame), output, delivered, position };
      cachedStatus = killedStatus(last, statusCursor.omitted);
    },
  };
  // `read` is status() without the refusal: for the frame that closes a tool call the machine
  // admitted before its deadline, so a command that call started is never lost unseen.
  return { handle, read };
};

/** A handle with the read its own machine uses inside a call it already admitted. */
export type StartedCommand = ReturnType<typeof commandHandle>;
export type CommandHandle = StartedCommand["handle"];
