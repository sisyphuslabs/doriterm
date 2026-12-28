// Agents waiting on a person (#93): a live terminal whose program said it is blocked (hc's status
// kind and msg), and an omo session, live or parked, with an open question in its record. Each
// machine reads its own records; one that cannot be read is listed in `failed`, never as empty.
import { answerApi, type WaitingDeps } from "./agents-answer.ts";
import { agentTree } from "./agents.ts";
import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail, unknownMachine } from "./errors.ts";
import { list, rawOf, text } from "./json.ts";
import type { Question } from "./question-records.ts";
import { LOCAL, type Rpc } from "./rpc.ts";
import { listedThreads } from "./omo-thread-sdk.ts";
import { readSessions } from "./session-records.ts";
import type { Opener } from "./terminals.ts";

export type WaitingRow = {
  readonly machine: string;
  /** The live terminal that waits; none for a session read from its record. */
  readonly terminal: string | undefined;
  /** The omo session (thread id) that waits; none for a terminal-only row. */
  readonly thread: string | undefined;
  readonly name: string | undefined;
  /** Who opened it; for a session row, `person` when a terminal a person opened runs in its folder. */
  readonly opener: Opener;
  readonly protected: boolean;
  /** permission, question or auth; `blocked` when the program did not say. */
  readonly why: string;
  readonly since: string | undefined;
  readonly text: string | undefined;
  /** The id an answer must carry; none for a terminal-only row. */
  readonly requestId: string | undefined;
  readonly questions: readonly Question[];
  /** The session record on its machine, and when it was last written. */
  readonly record: string | undefined;
  readonly recordWrittenAt: string | undefined;
  /**
   * Whether omo's thread list carries the session; undefined for a terminal row or when the list
   * could not be read. A request whose thread is not listed, or whose seat has a newer session, is
   * stale: answering wakes a replaced session into its old brief.
   */
  readonly listed: boolean | undefined;
  /** The session's own holds (unattended, goal_paused, ...): an answer waits behind them, not landing. */
  readonly holds: readonly string[];
};
export type WaitingFailure = {
  /** What to do next, from the error itself (`this needs omo ...` on a machine without omo). */
  readonly hint?: string;
  readonly machine: string;
  readonly code: string;
  readonly message: string;
};
export type WaitingList = {
  readonly rows: readonly WaitingRow[];
  readonly failed: readonly WaitingFailure[];
};
export type WaitingOptions = { readonly on?: string | readonly string[]; readonly days?: number };
export const waitingApi = (rpc: Rpc, caller: string | undefined, deps: WaitingDeps = {}) => {
  const waiting = async (options: WaitingOptions = {}): Promise<WaitingList> => {
    checkOptions(fail, "agents.waiting", options, ["on", "days"]);
    const reply = await rpc("terminal.list", { all: true });
    const known = [
      LOCAL,
      ...list(rawOf(reply), "machines").flatMap((each) => text(rawOf(each), "name") ?? []),
    ];
    const machines = options.on === undefined ? known : [...new Set([options.on].flat())];
    for (const machine of machines)
      if (!known.includes(machine)) throw unknownMachine(machine, known);
    const tree = agentTree(reply).filter((row) => machines.includes(row.terminal.machine));
    const rows: WaitingRow[] = tree
      .filter((row) => row.status === "blocked")
      .map((row) => ({
        machine: row.terminal.machine,
        terminal: row.terminal.address,
        thread: undefined,
        name: row.terminal.name,
        opener: row.opener,
        protected: row.protected,
        why: row.why ?? "blocked",
        since: undefined,
        text: row.message,
        requestId: undefined,
        questions: [],
        record: undefined,
        recordWrittenAt: undefined,
        listed: undefined,
        holds: [],
      }));
    const failed: WaitingFailure[] = [];
    const threadsOn = async (
      machine: string,
      records: number,
    ): Promise<ReadonlySet<string> | undefined> => {
      if (records === 0) return undefined;
      try {
        return await listedThreads(rpc, caller, machine);
      } catch (error) {
        const code = error instanceof DoritermError ? error.code : "failed";
        failed.push({
          machine,
          code,
          message: error instanceof Error ? error.message : String(error),
          ...(error instanceof DoritermError && error.hint ? { hint: error.hint } : {}),
        });
        return undefined;
      }
    };
    const reads = await Promise.all(
      machines.map((machine) =>
        readSessions(rpc, caller, machine, { days: options.days }).then(
          async (each) => ({
            machine,
            reads: each,
            threads: await threadsOn(machine, each.length),
          }),
          (error: unknown) => {
            const code = error instanceof DoritermError ? error.code : "failed";
            failed.push({
              machine,
              code,
              message: error instanceof Error ? error.message : String(error),
              ...(error instanceof DoritermError && error.hint ? { hint: error.hint } : {}),
            });
            return { machine, reads: [], threads: undefined };
          },
        ),
      ),
    );
    for (const { machine, reads: each, threads } of reads) {
      const theirs = tree
        .filter((row) => row.protected && row.terminal.machine === machine)
        .map((row) => row.terminal.cwd);
      for (const read of each) {
        if (read.error !== undefined)
          failed.push({
            machine,
            code: "records_unreadable",
            message: `${read.path}: ${read.error}`,
          });
        const mine = read.cwd !== undefined && theirs.includes(read.cwd);
        for (const question of read.open) {
          rows.push({
            machine,
            terminal: undefined,
            thread: read.thread,
            name: read.name,
            opener: mine ? "person" : "agent",
            protected: mine,
            why: "question",
            since: question.askedAt,
            text: question.questions[0]?.question,
            requestId: question.requestId,
            questions: question.questions,
            record: read.path,
            recordWrittenAt: read.writtenAt,
            holds: read.holds,
            listed:
              read.thread === undefined || threads === undefined
                ? undefined
                : threads.has(read.thread),
          });
        }
      }
    }
    return { rows: rows.sort((a, b) => (a.since ?? "").localeCompare(b.since ?? "")), failed };
  };

  return { waiting, answer: answerApi(rpc, caller, waiting, deps) };
};
