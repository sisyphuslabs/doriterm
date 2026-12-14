// The states and rules of bunshin's crates/bunshin-transport/src/loopback_terminal/lifecycle.rs.
import type { CommandState } from "../../src/bunshin/command-types.ts";

export const TERMINAL_INPUT_QUIET_MS = 1_000;
export const COMMAND_STATES: readonly CommandState[] = [
  "starting",
  "running",
  "waiting_input",
  "exited",
  "killed",
  "lost",
];

export type TerminalLifecycle =
  | {
      readonly state: "starting" | "running" | "waiting_input";
      readonly stdinOpen: boolean;
      readonly outputClosed: boolean;
    }
  | {
      readonly state: "exited";
      readonly exitCode: number;
      readonly stdinOpen: false;
      readonly outputClosed: boolean;
    }
  | { readonly state: "killed"; readonly stdinOpen: false; readonly outputClosed: boolean }
  | {
      readonly state: "lost";
      readonly reason: "unknown_handle" | "agent_restarted" | "exit_status_unavailable";
      readonly stdinOpen: false;
      readonly outputClosed: boolean;
    };

export type Outcome =
  | { readonly kind: "live" }
  | { readonly kind: "exited"; readonly exitCode: number }
  | { readonly kind: "lost" }
  | { readonly kind: "killed" };

export type Facts = {
  readonly outcome: Outcome;
  readonly outputClosed: boolean;
  /** The last output or non-empty write (bunshin-pty's `quiet_since`), on the session's clock. */
  readonly quietSinceMs: number;
};

/** Stdin is attached only while the program runs and its output is open (bunshin-pty process.rs). */
export const stdinOpen = (facts: Facts): boolean =>
  facts.outcome.kind === "live" && !facts.outputClosed;

export const lifecycleOf = (facts: Facts, nowMs: number): TerminalLifecycle => {
  const { outcome, outputClosed } = facts;
  if (outcome.kind === "exited") {
    return { state: "exited", exitCode: outcome.exitCode, stdinOpen: false, outputClosed };
  }
  if (outcome.kind === "killed") return { state: "killed", stdinOpen: false, outputClosed };
  if (outcome.kind === "lost") {
    return { state: "lost", reason: "exit_status_unavailable", stdinOpen: false, outputClosed };
  }
  const open = stdinOpen(facts);
  const quiet = nowMs - facts.quietSinceMs >= TERMINAL_INPUT_QUIET_MS;
  return { state: open && quiet ? "waiting_input" : "running", stdinOpen: open, outputClosed };
};

export const quietBoundaryMs = (facts: Facts): number | undefined =>
  stdinOpen(facts) ? facts.quietSinceMs + TERMINAL_INPUT_QUIET_MS : undefined;

export const isFinal = (lifecycle: TerminalLifecycle): boolean =>
  lifecycle.state === "exited" || lifecycle.state === "killed" || lifecycle.state === "lost";

/** The result `state` bunshin reports for a lifecycle (lifecycle/result.rs). */
const RESULT_STATES: Readonly<Record<CommandState, "running" | "completed" | "task-failed">> = {
  starting: "running",
  running: "running",
  waiting_input: "running",
  exited: "completed",
  killed: "task-failed",
  lost: "task-failed",
};

export const resultState = (
  lifecycle: TerminalLifecycle,
): "running" | "completed" | "task-failed" => RESULT_STATES[lifecycle.state];

const isCommandState = (value: unknown): value is CommandState =>
  COMMAND_STATES.some((state) => state === value);

export const parseUntil = (value: unknown): readonly CommandState[] | undefined => {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const states = value.filter(isCommandState);
  return states.length === value.length ? states : undefined;
};

export const expectActivityAdmissible = (ms: number, data: string): boolean =>
  Number.isInteger(ms) && ms >= 250 && ms <= 10_000 && data.length > 0;

export const INVALID_LIFECYCLE_OPTIONS = "invalid terminal lifecycle options";
