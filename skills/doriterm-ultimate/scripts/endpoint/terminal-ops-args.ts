// The argument rules of bunshin's packages/machine-sdk/src/handlers-terminal.ts: aliases, the
// yield defaults and their clamp, and `malformed_input` for anything else.
import type { CommandState } from "../src/bunshin/command-types.ts";
import { isRaw, type Raw } from "../src/json.ts";
import { TerminalInvokeError } from "./pty/frame.ts";
import { INVALID_LIFECYCLE_OPTIONS, parseUntil } from "./pty/lifecycle.ts";

// packages/protocol/src/mesh.ts TERMINAL_YIELD_MIN_MS and TERMINAL_MAX_YIELD_MS.
const YIELD_MIN_MS = 250;
const YIELD_MAX_MS = 10_000;
export const DEFAULT_EXEC_YIELD_MS = YIELD_MAX_MS;
export const DEFAULT_WAIT_YIELD_MS = 1_000;
export const DEFAULT_WRITE_YIELD_MS = 250;

export const malformed = (message: string): TerminalInvokeError =>
  new TerminalInvokeError("malformed_input", message);

export const inputRecord = (args: unknown): Raw => {
  if (!isRaw(args)) throw malformed("args must be an object");
  return args;
};

const aliasEntry = (record: Raw, keys: readonly string[]) => {
  for (const key of keys) {
    if (record[key] !== undefined) return { key, value: record[key] };
  }
  return undefined;
};

export const stringAlias = (record: Raw, keys: readonly string[]): string | undefined => {
  const entry = aliasEntry(record, keys);
  if (entry === undefined) return undefined;
  if (typeof entry.value !== "string") throw malformed(`${entry.key} must be a string`);
  return entry.value;
};

export const countAlias = (record: Raw, keys: readonly string[]): number | undefined => {
  const entry = aliasEntry(record, keys);
  if (entry === undefined) return undefined;
  const { key, value } = entry;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw malformed(`${key} must be a non-negative safe integer`);
  }
  return value;
};

export const handleFrom = (record: Raw): string => {
  const handleId = stringAlias(record, ["handle_id", "handleId", "id"]);
  if (handleId === undefined || handleId.length === 0) throw malformed("missing handleId");
  return handleId;
};

export const lastSeqFrom = (record: Raw): number | undefined =>
  countAlias(record, ["last_seq", "lastSeq"]);

export const yieldFrom = (record: Raw, fallback: number): number => {
  const value = countAlias(record, ["yield_ms", "yieldMs", "yield-time_ms"]);
  return Math.min(YIELD_MAX_MS, Math.max(YIELD_MIN_MS, value ?? fallback));
};

// bunshin's TS handler drops `until`; the mesh contract carries it, and the recorder checks it as
// loopback_terminal/lifecycle.rs does.
export const untilFrom = (record: Raw): { readonly until?: readonly CommandState[] } => {
  if (record["until"] === undefined) return {};
  const until = parseUntil(record["until"]);
  if (until === undefined || until.length === 0) throw malformed(INVALID_LIFECYCLE_OPTIONS);
  return { until };
};
