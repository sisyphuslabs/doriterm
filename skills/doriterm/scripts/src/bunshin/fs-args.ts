import { kindFor, NEXT_STEP } from "../dialect/kinds.ts";
import { SEARCH_LIMIT } from "../dialect/search.ts";
import { BunshinError } from "./errors.ts";
import type { Raw } from "../json.ts";

// bunshin's fs op errors and argument limits, from machine-sdk handlers-fs.ts and
// handlers-fs-runtime.ts.
export class FsInvokeError extends BunshinError {
  constructor(code: string, message: string, cause?: unknown) {
    const kind = kindFor(code, { invalid_limit: "usage" });
    super(kind, code, message, { hint: NEXT_STEP[kind], cause });
    this.name = "FsInvokeError";
  }
}

export const invalidArgs = (message: string): FsInvokeError =>
  new FsInvokeError("invalid_args", message);

export const fsError = (code: string, path: string): FsInvokeError =>
  new FsInvokeError(code, `${code}: ${JSON.stringify(path)}`);

type LimitRule = {
  readonly key: "limit" | "limit_bytes";
  readonly fallback: number;
  readonly max?: number;
  readonly operation: string;
};

const MAX_ENTRIES = 10_000;
const READ_BYTES = 10 * 1024 * 1024;

export const READ_LIMIT = {
  key: "limit_bytes",
  fallback: READ_BYTES,
  max: READ_BYTES,
  operation: "fs.read",
} as const satisfies LimitRule;
export const LIST_LIMIT: LimitRule = {
  key: "limit",
  fallback: 1_000,
  max: MAX_ENTRIES,
  operation: "fs.list",
};
export const GLOB_LIMIT: LimitRule = {
  key: "limit",
  fallback: SEARCH_LIMIT,
  operation: "fs.glob",
};
export const GREP_LIMIT: LimitRule = { ...GLOB_LIMIT, operation: "fs.grep" };

export const limitArg = (args: Raw, rule: LimitRule): number => {
  const value = args[rule.key];
  if (value === undefined) return rule.fallback;
  const { max = Number.MAX_SAFE_INTEGER } = rule;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= max)
    return value;
  const range = rule.max === undefined ? "a whole number from 1" : `between 1 and ${rule.max}`;
  throw new FsInvokeError(
    "invalid_limit",
    `invalid_limit: ${rule.operation} ${rule.key} must be ${range}`,
  );
};

export const stringArg = (args: Raw, key: string, operation: string): string => {
  const value = args[key];
  if (typeof value !== "string") throw invalidArgs(`${operation} requires args.${key}`);
  return value;
};
