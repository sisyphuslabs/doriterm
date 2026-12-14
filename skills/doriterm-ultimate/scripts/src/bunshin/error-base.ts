import { isRetryable, type Fail, type Kind } from "../dialect/kinds.ts";

/** The one error class of herdr-bunshin (#24, section 6); every named error extends it. */
export class BunshinError extends Error {
  readonly kind: Kind;
  readonly code: string;
  readonly hint: string;
  readonly retryable: boolean;
  constructor(
    kind: Kind,
    code: string,
    message: string,
    options: { readonly hint: string; readonly cause?: unknown },
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "BunshinError";
    this.kind = kind;
    this.code = code;
    this.hint = options.hint;
    this.retryable = isRetryable(kind);
  }
}

/** How the dialect helpers make a BunshinError. */
export const fail: Fail = (kind, code, message, hint) =>
  new BunshinError(kind, code, message, { hint });

/** Whether `error` is a herdr-bunshin error of `kind`. */
export const isKind = (error: unknown, kind: Kind): error is BunshinError =>
  error instanceof BunshinError && error.kind === kind;
