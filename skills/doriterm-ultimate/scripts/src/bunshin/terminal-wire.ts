// bunshin's four terminal operations as they travel: packages/protocol/src/terminal.ts and the
// terminalExec / terminalWrite / terminalWait / terminalKill contracts of packages/protocol/src/mesh.ts.
// The caller's handle and the recorder on the machine both take their shapes from here.
import { count, isRaw, text, type Raw } from "../json.ts";
import { TerminalFrameError } from "./command-errors.ts";
import type { CommandState } from "./command-types.ts";

export type { CommandState };

export const COMMAND_STATES = [
  "starting",
  "running",
  "waiting_input",
  "exited",
  "killed",
  "lost",
] as const satisfies readonly CommandState[];

/** The protocol feature a machine advertises when it reports lifecycles and gates stdin on activity. */
export const LIFECYCLE_FEATURE = "terminal-lifecycle:v1";
export const TERMINAL_YIELD_MIN_MS = 250;
export const TERMINAL_MAX_YIELD_MS = 10_000;

export const LOST_REASONS = [
  "unknown_handle",
  "agent_restarted",
  "exit_status_unavailable",
] as const;
export type LostReason = (typeof LOST_REASONS)[number];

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
      readonly reason: LostReason;
      readonly stdinOpen: false;
      readonly outputClosed: boolean;
    };

export type StdinEffect = { readonly acceptedBytes: number; readonly observed: boolean };

/** `state` is free text on the wire: bunshin's agents answer "running" or "completed". */
export type TerminalResult = {
  readonly handleId: string;
  readonly output: string;
  readonly state: string;
  readonly lifecycle?: TerminalLifecycle;
  readonly stdinEffect?: StdinEffect;
  readonly lastSeq: number;
  readonly truncated: boolean;
  readonly omittedBytes: number;
  readonly totalBytes: number;
  readonly exitCode?: number;
  readonly startedAtMs?: number;
  readonly elapsedMs?: number;
};

export type TerminalKillResult = {
  readonly handleId: string;
  readonly state: "task-failed";
  readonly reason: "killed";
  readonly lifecycle?: TerminalLifecycle;
};

export type TerminalExecArgs = {
  readonly cmd: string;
  readonly workdir?: string;
  readonly yield_ms?: number;
  readonly lifecycleVersion?: 1;
};

type TerminalIdentity = {
  readonly handle_id: string;
  readonly yield_ms?: number;
  readonly last_seq?: number;
};

export type TerminalWriteArgs = TerminalIdentity & {
  readonly data?: string;
  readonly lifecycleVersion?: 1;
  readonly expectActivityMs?: number;
};

export type TerminalWaitArgs = TerminalIdentity & {
  readonly lifecycleVersion?: 1;
  readonly until?: readonly CommandState[];
};

export type TerminalKillArgs = { readonly handle_id: string; readonly lifecycleVersion?: 1 };

export type TerminalOps = {
  exec_command(args: TerminalExecArgs): Promise<unknown>;
  write_stdin(args: TerminalWriteArgs): Promise<unknown>;
  wait_for_command(args: TerminalWaitArgs): Promise<unknown>;
  kill_terminal(args: TerminalKillArgs): Promise<unknown>;
};

const isInteger = (value: unknown): value is number => Number.isInteger(value);

const onlyKeys = (raw: Raw, keys: readonly string[]): boolean =>
  Object.keys(raw).every((key) => keys.includes(key));

const lifecycleOf = (raw: Raw): TerminalLifecycle | undefined => {
  const { state, stdinOpen, outputClosed } = raw;
  if (typeof outputClosed !== "boolean") return undefined;
  switch (state) {
    case "starting":
    case "running":
    case "waiting_input":
      return typeof stdinOpen === "boolean" && onlyKeys(raw, ["state", "stdinOpen", "outputClosed"])
        ? { state, stdinOpen, outputClosed }
        : undefined;
    case "exited": {
      const { exitCode } = raw;
      return isInteger(exitCode) &&
        stdinOpen === false &&
        onlyKeys(raw, ["state", "exitCode", "stdinOpen", "outputClosed"])
        ? { state, exitCode, stdinOpen, outputClosed }
        : undefined;
    }
    case "killed":
      return stdinOpen === false && onlyKeys(raw, ["state", "stdinOpen", "outputClosed"])
        ? { state, stdinOpen, outputClosed }
        : undefined;
    case "lost": {
      const reason = LOST_REASONS.find((known) => known === raw["reason"]);
      return reason !== undefined &&
        stdinOpen === false &&
        onlyKeys(raw, ["state", "reason", "stdinOpen", "outputClosed"])
        ? { state, reason, stdinOpen, outputClosed }
        : undefined;
    }
    default:
      return undefined;
  }
};

/** Absent stays absent; anything else must be one of the schema's four shapes, no extra keys. */
export const parseTerminalLifecycle = (value: unknown): TerminalLifecycle | undefined => {
  if (value === undefined) return undefined;
  const lifecycle = isRaw(value) ? lifecycleOf(value) : undefined;
  if (lifecycle === undefined) throw new TerminalFrameError("lifecycle");
  return lifecycle;
};

const parseStdinEffect = (value: unknown): StdinEffect | undefined => {
  if (value === undefined) return undefined;
  if (isRaw(value) && onlyKeys(value, ["acceptedBytes", "observed"])) {
    const { acceptedBytes, observed } = value;
    if (isInteger(acceptedBytes) && typeof observed === "boolean")
      return { acceptedBytes, observed };
  }
  throw new TerminalFrameError("stdinEffect");
};

/** As bunshin's parseTerminalFrame: four fields required, the counts default from `lastSeq`. */
export const parseTerminalResult = (value: unknown, label: string): TerminalResult => {
  const raw = isRaw(value) ? value : {};
  const handleId = text(raw, "handleId");
  const output = text(raw, "output");
  const state = text(raw, "state");
  const lastSeq = count(raw, "lastSeq");
  if (
    handleId === undefined ||
    output === undefined ||
    state === undefined ||
    lastSeq === undefined
  )
    throw new TerminalFrameError(label);
  const lifecycle = parseTerminalLifecycle(raw["lifecycle"]);
  const stdinEffect = parseStdinEffect(raw["stdinEffect"]);
  const truncated = raw["truncated"];
  const exitCode = count(raw, "exitCode");
  const startedAtMs = count(raw, "startedAtMs");
  const elapsedMs = count(raw, "elapsedMs");
  return {
    ...(lifecycle === undefined ? {} : { lifecycle }),
    ...(stdinEffect === undefined ? {} : { stdinEffect }),
    handleId,
    output,
    state,
    lastSeq,
    truncated: typeof truncated === "boolean" ? truncated : false,
    omittedBytes: count(raw, "omittedBytes") ?? 0,
    totalBytes: count(raw, "totalBytes") ?? lastSeq,
    ...(exitCode === undefined ? {} : { exitCode }),
    ...(startedAtMs === undefined ? {} : { startedAtMs }),
    ...(elapsedMs === undefined ? {} : { elapsedMs }),
  };
};

export const parseTerminalKill = (value: unknown, label: string): TerminalKillResult => {
  const raw = isRaw(value) ? value : {};
  const handleId = text(raw, "handleId");
  const state = text(raw, "state");
  const reason = text(raw, "reason");
  if (handleId === undefined || state !== "task-failed" || reason !== "killed")
    throw new TerminalFrameError(label);
  const lifecycle = parseTerminalLifecycle(raw["lifecycle"]);
  return { handleId, state, reason, ...(lifecycle === undefined ? {} : { lifecycle }) };
};
