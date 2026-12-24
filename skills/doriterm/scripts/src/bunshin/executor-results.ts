import { count, isRaw, list, rawOf, text, type Raw } from "../json.ts";
import { ReadLimitError, BunshinError } from "./errors.ts";
import type { ProcessInfo } from "./extras.ts";
import type { GrepMatch } from "../dialect/search.ts";
import { shellAnswer, type ShellResult } from "./shell.ts";

// What the executor sends back is JSON from another machine: each result the machine handle
// returns is parsed here, field by field, into the type the caller-side path returns.

export class ExecutorResultError extends BunshinError {
  constructor(op: string) {
    super(
      "bug",
      "executor_result",
      `the executor answered ${op} with a result of an unexpected shape`,
      { hint: "restart it with m.restartAgent() so it runs this skill's version; else report it" },
    );
    this.name = "ExecutorResultError";
  }
}

const need = <T>(op: string, value: T | undefined): T => {
  if (value === undefined) throw new ExecutorResultError(op);
  return value;
};

const boolean = (raw: Raw, key: string): boolean | undefined => {
  const value = raw[key];
  return typeof value === "boolean" ? value : undefined;
};

const numberOrNull = (raw: Raw, key: string): number | null | undefined =>
  raw[key] === null ? null : count(raw, key);

const strings = (op: string, raw: Raw, key: string): readonly string[] =>
  list(raw, key).map((item) => need(op, typeof item === "string" ? item : undefined));

const object = (op: string, value: unknown): Raw => need(op, isRaw(value) ? value : undefined);

export const shellResultOf = (value: unknown): ShellResult => {
  const raw = object("shell", value);
  return {
    signal: need("shell", numberOrNull(raw, "signal")),
    stderr: need("shell", text(raw, "stderr")),
    stdout: need("shell", text(raw, "stdout")),
    exitCode: need("shell", numberOrNull(raw, "exitCode")),
    timedOut: need("shell", boolean(raw, "timedOut")),
    truncated: need("shell", boolean(raw, "truncated")),
    durationMs: need("shell", count(raw, "durationMs")),
  };
};

/** What invoke answers for a reply of `capability`: as it came, but a shell past its limit throws. */
export const invokeAnswer =
  (capability: string, given: unknown) =>
  (value: unknown): unknown =>
    capability === "shell"
      ? shellAnswer(shellResultOf(value), count(rawOf(given), "timeoutMs"))
      : value;

export const processInfoOf = (value: unknown): ProcessInfo => {
  const raw = object("process.info", value);
  return {
    pid: need("process.info", count(raw, "pid")),
    startedAtMs: need("process.info", count(raw, "startedAtMs")),
    cpuTimeMs: need("process.info", count(raw, "cpuTimeMs")),
    rssBytes: need("process.info", count(raw, "rssBytes")),
    command: need("process.info", text(raw, "command")),
  };
};

export const messageResultOf = (value: unknown) => {
  const raw = object("mesh.message", value);
  if (raw["accepted"] !== true) throw new ExecutorResultError("mesh.message");
  return {
    accepted: true,
    seq: need("mesh.message", count(raw, "seq")),
    inboxPath: need("mesh.message", text(raw, "inboxPath")),
  } as const;
};

export const globResultOf = (value: unknown) => {
  const raw = object("fs.glob", value);
  return {
    pattern: need("fs.glob", text(raw, "pattern")),
    matches: strings("fs.glob", raw, "matches"),
    truncated: need("fs.glob", boolean(raw, "truncated")),
  };
};

const grepMatchOf = (value: unknown): GrepMatch => {
  const raw = object("fs.grep", value);
  return {
    path: need("fs.grep", text(raw, "path")),
    byteOffset: need("fs.grep", count(raw, "byteOffset")),
    snippet: need("fs.grep", text(raw, "snippet")),
    utf8Lossy: need("fs.grep", boolean(raw, "utf8Lossy")),
  };
};

export const grepResultOf = (value: unknown) => {
  const raw = object("fs.grep", value);
  return {
    path: need("fs.grep", text(raw, "path")),
    matches: list(raw, "matches").map(grepMatchOf),
    truncated: need("fs.grep", boolean(raw, "truncated")),
    ...(raw["skipped"] === undefined ? {} : { skipped: strings("fs.grep", raw, "skipped") }),
  };
};

export const restartResultOf = (value: unknown) => {
  const raw = object("agent.restart", value);
  return {
    scheduledInMs: need("agent.restart", count(raw, "scheduledInMs")),
    pid: need("agent.restart", count(raw, "pid")),
  };
};

/** As bunshin's composed readBytes: a cut file is refused, never handed back in part. */
export const readBytesOf = (
  value: unknown,
  path: string,
  limitBytes: number,
  hint?: string,
): Uint8Array => {
  const raw = object("fs.read", value);
  const bytes = rawOf(raw["bytes"]);
  if (raw["truncated"] === true || bytes["kind"] !== "full") {
    if (raw["truncated"] === true) throw new ReadLimitError(path, limitBytes, hint);
    throw new ExecutorResultError("fs.read");
  }
  return new Uint8Array(Buffer.from(need("fs.read", text(bytes, "base64")), "base64"));
};

export const writeResultOf = (value: unknown) => {
  const raw = object("fs.write", value);
  return {
    path: need("fs.write", text(raw, "path")),
    bytesWritten: need("fs.write", count(raw, "bytesWritten")),
  };
};
