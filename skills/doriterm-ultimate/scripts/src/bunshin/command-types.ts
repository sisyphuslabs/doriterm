export type CommandState = "starting" | "running" | "waiting_input" | "exited" | "killed" | "lost";
export type TerminalLifecycle = {
  readonly state: CommandState;
  readonly stdinOpen: boolean;
  readonly outputClosed: boolean;
  /** Set when `state` is "exited". */
  readonly exitCode?: number;
  /** Set when `state` is "lost". */
  readonly reason?: "unknown_handle" | "agent_restarted" | "exit_status_unavailable";
};
export type CommandStatus = {
  readonly state: CommandState;
  readonly lifecycle: TerminalLifecycle;
  readonly exitCode?: number;
  readonly elapsedMs: number;
  readonly output: string;
  readonly truncated: boolean;
  /** A lower bound: hc does not say how much its history dropped, so a cut counts as 1 byte. */
  readonly omittedBytes: number;
  readonly totalBytes: number;
  readonly lastSeq: number;
};
export type CommandExit = {
  readonly exitCode: number;
  readonly output: string;
  readonly durationMs: number;
  readonly truncated: boolean;
  /** A lower bound: hc does not say how much its history dropped, so a cut counts as 1 byte. */
  readonly omittedBytes: number;
};
export type CommandWaitOptions = {
  readonly until: readonly CommandState[];
  readonly timeoutSeconds?: number;
};
export type CommandWaitResult = {
  readonly status: CommandStatus;
  readonly matched: boolean;
  readonly reason: string;
};
export type CommandWriteResult = {
  readonly status: CommandStatus;
  readonly stdinEffect: { readonly observed: boolean; readonly acceptedBytes: number };
};
export type SpawnOptions = { readonly cwd?: string };
