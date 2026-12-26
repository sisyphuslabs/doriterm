// exec_command: the recorder runs as the program of a new hc terminal, so the person can open it
// in Doriterm, and its session name is the terminal's id, so a handle needs no table. hc numbers
// terminals per core, so another core's recorder may have left a socket or snapshot under that id:
// each start has a name of its own, and its first look takes only what carries it.
import { hasCode } from "../src/errors.ts";
import type { Hc } from "../src/hc/client.ts";
import { quote } from "../src/bunshin/remote.ts";
import { WORKER_LABEL } from "../src/bunshin/wire.ts";
import { count, rawOf, text } from "../src/json.ts";
import { pause, type Clock } from "./clock.ts";
import { TerminalInvokeError } from "./pty/frame.ts";
import { COMMAND_STATES } from "./pty/lifecycle.ts";
import { checkSession, type Roots } from "./pty/paths.ts";
import { finalFrame } from "./terminal-ops-final.ts";
import { type Dial, settleReply } from "./terminal-ops-reply.ts";

export const RECORDER_LABEL = "pty";
/** How long a new recorder may take to answer on its socket. */
export const START_BOUND_MS = 10_000;
export const START_POLL_MS = 50;

export type StartDeps = {
  readonly hc: Hc;
  readonly roots: Roots;
  readonly bun: string;
  readonly main: string;
  readonly clock: Clock;
  readonly dial: Dial;
};

export type StartRequest = {
  readonly command: string;
  readonly cwd: string | undefined;
  readonly yieldMs: number;
};

// hc runs a line through `sh -c`, which expands the terminal's own id there.
export const recorderLine = (bun: string, main: string, start: string, command: string): string =>
  `exec ${quote(bun)} ${quote(main)} pty "$HC_TERMINAL_ID" --start ${start} -- sh -c ${quote(command)}`;

const gone = (error: unknown): boolean => hasCode(error, "not_found");

const ended = async (hc: Hc, terminal: string): Promise<boolean> => {
  try {
    return (await hc.terminal.get({ terminal })).state !== "live";
  } catch (error) {
    if (gone(error)) return true;
    throw error;
  }
};

const printed = async (hc: Hc, terminal: string): Promise<string> => {
  try {
    return (await hc.terminal.read({ terminal })).text.trim();
  } catch (error) {
    if (gone(error)) return "(its terminal is already removed)";
    throw error;
  }
};

// The first look answers at once: an `until` every state matches never waits.
const firstLook = async (deps: StartDeps, session: string, start: string): Promise<unknown> => {
  const { hc, roots, clock, dial } = deps;
  const deadline = clock.now() + START_BOUND_MS;
  for (;;) {
    const reply = await dial(session, { kind: "frame", until: COMMAND_STATES });
    if (reply?.["start"] === start) return settleReply(session, reply);
    const final = finalFrame(roots, session, {}, start);
    if (final !== undefined) return final;
    if (await ended(hc, session)) {
      const late = finalFrame(roots, session, {}, start);
      if (late !== undefined) return late;
      const output = await printed(hc, session);
      throw new TerminalInvokeError(
        "terminal_error",
        `the recorder of ${session} ended before it answered: ${output}`,
      );
    }
    if (clock.now() >= deadline) {
      await hc.terminal.kill({ terminal: session }).catch((error: unknown) => {
        if (!gone(error)) throw error;
      });
      throw new TerminalInvokeError(
        "terminal_error",
        `the recorder of ${session} did not answer within ${START_BOUND_MS} ms`,
      );
    }
    await pause(clock, START_POLL_MS).done;
  }
};

/** handlers-terminal-store.ts start: wait for a change up to the yield, then the whole output. */
export const startRecorded = async (deps: StartDeps, request: StartRequest): Promise<unknown> => {
  const start = crypto.randomUUID();
  const started = await deps.hc.terminal.run({
    line: recorderLine(deps.bun, deps.main, start, request.command),
    ...(request.cwd === undefined ? {} : { cwd: request.cwd }),
    no_parent: true,
    no_notify: true,
    rm: true,
    labels: { [WORKER_LABEL]: RECORDER_LABEL },
  });
  const session = checkSession(started.address);
  const first = rawOf(await firstLook(deps, session, start));
  if ((count(first, "totalBytes") ?? 0) > 0 || text(first, "state") !== "running") return first;
  // The cursor of the first look: output that lands before the recorder reads this request
  // still counts as new, so the start answers at once instead of waiting out the yield.
  const reply = await deps.dial(session, {
    kind: "frame",
    yieldMs: request.yieldMs,
    lastSeq: count(first, "totalBytes") ?? 0,
  });
  if (reply !== undefined) return settleReply(session, reply);
  return finalFrame(deps.roots, session, {}) ?? first;
};
