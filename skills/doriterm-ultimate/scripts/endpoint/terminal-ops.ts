// bunshin's four terminal operations served from pty recordings. A handle whose recorder answers
// is asked; one whose recorder ended answers from its final snapshot; anything else (a terminal
// that is not a recording, a name, an address) goes to `fallback`, which guards the person's own.
import type { Hc } from "../src/hc/client.ts";
import type { Raw } from "../src/json.ts";
import type { Clock } from "./clock.ts";
import { TerminalInvokeError } from "./pty/frame.ts";
import type { PtyRequest } from "./pty/protocol.ts";
import { checkSession, type Roots, UnsafePathError } from "./pty/paths.ts";
import {
  countAlias,
  DEFAULT_EXEC_YIELD_MS,
  DEFAULT_WAIT_YIELD_MS,
  DEFAULT_WRITE_YIELD_MS,
  handleFrom,
  inputRecord,
  lastSeqFrom,
  malformed,
  stringAlias,
  untilFrom,
  yieldFrom,
} from "./terminal-ops-args.ts";
import { finalFrame, finishedKill, finishedWrite } from "./terminal-ops-final.ts";
import { type Dial, settleReply } from "./terminal-ops-reply.ts";
import { startRecorded } from "./terminal-ops-start.ts";

export type TerminalOp = (args: unknown) => Promise<unknown>;
export type TerminalOps = {
  readonly exec_command: TerminalOp;
  readonly write_stdin: TerminalOp;
  readonly wait_for_command: TerminalOp;
  readonly kill_terminal: TerminalOp;
};
type HandleOp = Exclude<keyof TerminalOps, "exec_command">;

export type RecordedDeps = {
  /** The hc core on this machine. */
  readonly hc: Hc;
  readonly roots: Roots;
  /** Bun and this tree's endpoint/main.ts, which the new terminal runs as `main.ts pty`. */
  readonly bun: string;
  readonly main: string;
  readonly clock: Clock;
  readonly dial: Dial;
  readonly fallback: Pick<TerminalOps, HandleOp>;
};

const sessionOf = (handleId: string): string | undefined => {
  try {
    return checkSession(handleId);
  } catch (error) {
    if (error instanceof UnsafePathError) return undefined;
    throw error;
  }
};

type Route = {
  readonly request: PtyRequest;
  readonly final: (session: string) => unknown;
};

export const recordedTerminalOps = (deps: RecordedDeps): TerminalOps => {
  const { roots, dial, fallback } = deps;
  const answer = async (op: HandleOp, args: unknown, route: (record: Raw) => Route) => {
    const record = inputRecord(args);
    const session = sessionOf(handleFrom(record));
    if (session === undefined) return fallback[op](args);
    const { request, final } = route(record);
    const reply = await dial(session, request);
    if (reply !== undefined) return settleReply(session, reply);
    return final(session) ?? fallback[op](args);
  };
  return {
    exec_command: async (args) => {
      const record = inputRecord(args);
      const command = stringAlias(record, ["cmd", "command"]);
      if (command === undefined) throw malformed("exec_command requires cmd or command");
      if (command.trim().length === 0) {
        throw new TerminalInvokeError("empty_command", "command must not be empty");
      }
      const cwd = stringAlias(record, ["workdir"]);
      const yieldMs = yieldFrom(record, DEFAULT_EXEC_YIELD_MS);
      return startRecorded(deps, { command, cwd, yieldMs });
    },
    write_stdin: (args) =>
      answer("write_stdin", args, (record) => {
        const data = stringAlias(record, ["data", "chars"]) ?? "";
        const yieldMs = yieldFrom(
          record,
          data.length === 0 ? DEFAULT_WAIT_YIELD_MS : DEFAULT_WRITE_YIELD_MS,
        );
        const lastSeq = lastSeqFrom(record);
        const expectActivityMs = countAlias(record, ["expectActivityMs"]);
        return {
          request: {
            kind: "write",
            data,
            yieldMs,
            ...(lastSeq === undefined ? {} : { lastSeq }),
            ...(expectActivityMs === undefined ? {} : { expectActivityMs }),
          },
          final: (session) => finishedWrite(roots, session, lastSeq),
        };
      }),
    wait_for_command: (args) =>
      answer("wait_for_command", args, (record) => {
        const yieldMs = yieldFrom(record, DEFAULT_WAIT_YIELD_MS);
        const lastSeq = lastSeqFrom(record);
        const cursor = lastSeq === undefined ? {} : { lastSeq };
        const until = untilFrom(record);
        return {
          request: { kind: "frame", yieldMs, ...cursor, ...until },
          final: (session) => finalFrame(roots, session, { ...cursor, ...until }),
        };
      }),
    kill_terminal: (args) =>
      answer("kill_terminal", args, () => ({
        request: { kind: "kill" },
        final: (session) => finishedKill(roots, session),
      })),
  };
};
