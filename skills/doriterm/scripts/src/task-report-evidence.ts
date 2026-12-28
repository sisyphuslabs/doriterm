// Why a handed-out task has no report, judged only from what the worker's core says about its
// terminal. What the core cannot tell is `unknown`: a guess here gets work done twice, or never.
import { agentTree } from "./agents.ts";
import { flag, isRaw, rawOf, text, type Raw } from "./json.ts";
import type { Handed } from "./task-own.ts";
import { parseTerminal } from "./terminals.ts";

/**
 * `died`: its program is over. `not_started`: it runs, and has not worked since it was handed the
 * task. `waiting`: it waits on a person. `working`: it is at work. `quiet`: it worked, stopped, and
 * did not report. `unknown`: the evidence does not tell which.
 */
export type Unreported = "died" | "not_started" | "waiting" | "working" | "quiet" | "unknown";

export type Judged = {
  readonly state: Unreported;
  /** The facts the state rests on. */
  readonly evidence: string;
  /** What to do next, naming the call. */
  readonly next: string;
};

const endedHow = (raw: Raw): string => {
  const { exitCode, signalName, signal } = parseTerminal(raw);
  if (signal !== undefined) return `ended by ${signalName ?? `signal ${signal}`}`;
  if (exitCode !== undefined) return `exited with code ${exitCode}`;
  return `is over (${text(raw, "reason") ?? "the core names no reason"})`;
};

/** `raw` is the terminal as its core has it now; undefined when that core no longer has it. */
export const judge = (address: string, handed: Handed, raw: Raw | undefined): Judged => {
  if (raw === undefined) {
    return {
      state: "died",
      evidence: `the core no longer has ${address}, and it removes a terminal only once its program is over`,
      next: "check the work itself before you hand it out again",
    };
  }
  const terminal = parseTerminal(raw);
  const look = `dt.terminal("${address}").read(40)`;
  if (terminal.state !== "live") {
    return {
      state: "died",
      evidence: `the program in ${address} ${endedHow(raw)}`,
      next: `${look} shows its last words; check the work itself before you hand it out again`,
    };
  }
  if (terminal.pid === undefined) {
    return {
      state: "unknown",
      evidence: `${address} is kept, but its core runs no program in it now (${text(raw, "reason") ?? "no reason given"})`,
      next: "read the result again in a moment",
    };
  }
  if (handed.pid !== undefined && terminal.pid !== handed.pid) {
    return {
      state: "unknown",
      evidence: `the program that got the task (pid ${handed.pid}) is gone, and ${address} now runs another (pid ${terminal.pid}): the same session resumed, or somebody else`,
      next: `${look} shows which; only the one that knows the ticket can report`,
    };
  }
  if (handed.pid === undefined && flag(raw, "keep")) {
    return {
      state: "unknown",
      evidence: `${address} runs pid ${terminal.pid}, but its core may have started that again in place and the first pid was never recorded`,
      next: `${look} shows what runs there`,
    };
  }
  const said = isRaw(raw["status"]) || Object.keys(rawOf(raw["records"])).length > 0;
  const [row] = agentTree({ terminals: [raw] });
  if (!flag(raw, "reported") || !said || row === undefined) {
    return {
      state: "unknown",
      evidence: `the program in ${address} runs (pid ${terminal.pid}) but does not tell its core whether it works`,
      next: `${look} shows what it does`,
    };
  }
  if (row.status === "working") {
    return {
      state: "working",
      evidence: `${address} says it is working`,
      next: `dt.terminal("${address}").wait() returns when it stops`,
    };
  }
  // By the state alone: what a program says of itself is its own to show, in its terminal.
  const words = terminal.status === "error" ? "error" : row.status;
  if (row.status === "blocked" && terminal.status !== "error") {
    return {
      state: "waiting",
      evidence: `${address} waits on a person (${words})`,
      next: "dt.agents.waiting() shows what it asks",
    };
  }
  if (terminal.turn <= handed.turn) {
    return {
      state: "not_started",
      evidence: `${address} runs and says ${words}, but no turn has begun since it was handed the task (turn ${terminal.turn})`,
      next: `it may still be starting; if this stays so, ${look} shows what holds it`,
    };
  }
  return {
    state: "quiet",
    evidence: `${address} worked since it was handed the task (turn ${handed.turn} to ${terminal.turn}), says ${words} now, and sent no report`,
    next: `${look} shows how its turn ended; it may wait for its own helpers (dt.agents.children("${address}"))`,
  };
};
