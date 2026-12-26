import { isCanonicalKind, kindFor, NEXT_STEP, type Kind } from "../dialect/kinds.ts";
import { BunshinError } from "./error-base.ts";

export { BunshinError, fail, isKind } from "./error-base.ts";
export {
  FanoutDuplicateTargetError,
  FanoutOptionsError,
  FanoutTimeoutError,
} from "./fanout-errors.ts";
export { LedgerMismatchError, TaskContextRequiredError } from "./task-errors.ts";

const fieldOf = (error: object, key: string): unknown => Reflect.get(error, key);

// A wrapped failure keeps the kind of what failed: a dialect error (this SDK's or the core's) as
// it is, a missing path as not_found, a time limit as timeout, anything else as failed.
const classify = (cause: unknown): readonly [Kind, string, string] => {
  if (typeof cause !== "object" || cause === null) {
    return ["failed", "session_failed", NEXT_STEP.failed];
  }
  const kind = fieldOf(cause, "kind");
  const code = fieldOf(cause, "code");
  const hint = fieldOf(cause, "hint");
  const said = cause instanceof Error ? cause.message : "";
  if (typeof kind === "string" && isCanonicalKind(kind)) {
    return [
      kind,
      typeof code === "string" ? code : kind,
      typeof hint === "string" && hint !== "" ? hint : NEXT_STEP[kind],
    ];
  }
  if (/^ENOENT/.test(said))
    return ["not_found", "not_found", "m.files.list(folder) shows what is there"];
  if (/^machine not found/.test(said)) {
    return ["not_found", "not_found", "bunshin.machines.list() shows every alias and id"];
  }
  if (/timed out after \d+ ms/.test(said)) {
    return ["timeout", "timed_out", "pass a larger timeoutSeconds, or spawn it and wait()"];
  }
  return ["failed", "session_failed", NEXT_STEP.failed];
};

export class MachineNotFoundError extends BunshinError {
  readonly lookup: string;
  constructor(lookup: string) {
    super("not_found", "machine_not_found", `machine not found: ${lookup}`, {
      hint: "bunshin.machines.list() shows every machine's alias, id, os, arch and tags",
    });
    this.name = "MachineNotFoundError";
    this.lookup = lookup;
  }
}

export class AmbiguousMachineLookupError extends BunshinError {
  readonly matches: readonly string[];
  constructor(lookup: string, matches: readonly string[]) {
    super(
      "usage",
      "ambiguous_machine",
      `ambiguous machine lookup: ${lookup} matches ${matches.join(", ")}`,
      {
        hint:
          `${matches.join(", ")} all match, and this lookup answers exactly one: name one by id ` +
          "or alias, or take several with machines.list().filter(...) or machines.fanout(...)",
      },
    );
    this.name = "AmbiguousMachineLookupError";
    this.matches = matches;
  }
}

export class CapabilityUnavailableError extends BunshinError {
  readonly capability: string;
  constructor(capability: string, why: string) {
    super(
      "unsupported",
      "capability_unavailable",
      `capability unavailable: ${capability} (${why})`,
      { hint: "bunshin.listTools(machine) lists what this machine serves; use one of those" },
    );
    this.name = "CapabilityUnavailableError";
    this.capability = capability;
  }
}

export class BunshinSessionError extends BunshinError {
  readonly operation: string;
  readonly target: string;
  constructor(operation: string, target: string, cause: unknown) {
    const why = cause instanceof Error ? cause.message : String(cause);
    const [kind, code, hint] = classify(cause);
    super(kind, code, `${operation} on ${target} failed: ${why}`, { cause, hint });
    this.name = "BunshinSessionError";
    this.operation = operation;
    this.target = target;
  }
}

export class CommandKilledError extends BunshinError {
  constructor(handleId: string) {
    super("failed", "command_killed", `command ${handleId} was killed`, {
      hint: "start it again with m.spawn(command) if it is still needed",
    });
    this.name = "CommandKilledError";
  }
}

export class CommandHandleLostError extends BunshinError {
  readonly reason: string;
  constructor(handleId: string, reason = "unknown_handle") {
    super(
      "not_found",
      "command_handle_lost",
      `command ${handleId} is no longer known to its machine: ${reason}`,
      { hint: "its terminal is gone; start the command again with m.spawn(command)" },
    );
    this.name = "CommandHandleLostError";
    this.reason = reason;
  }
}

export class ReadLimitError extends BunshinError {
  readonly path: string;
  readonly limitBytes: number;
  constructor(path: string, limitBytes: number, hint = "pass a larger limitBytes") {
    super("too_large", "read_limit", `${path} holds more than the limit of ${limitBytes} bytes`, {
      hint,
    });
    this.path = path;
    this.limitBytes = limitBytes;
    this.name = "ReadLimitError";
  }
}

export class ComposedToolInputError extends BunshinError {
  readonly reason: string;
  constructor(reason: string) {
    super("usage", "composed_tool_input", `invalid composed tool input: ${reason}`, {
      hint: "copy oldText from m.files.read(path) so it occurs in the file exactly once",
    });
    this.name = "ComposedToolInputError";
    this.reason = reason;
  }
}

export class StdinActivityTimeoutError extends BunshinError {
  readonly status: unknown;
  readonly acceptedBytes: number;
  constructor(status: unknown, acceptedBytes: number) {
    super(
      "outcome_unknown",
      "stdin_activity_unobserved",
      "stdin was accepted but no terminal activity was observed; do not resend the input",
      { hint: "read handle.status() and handle.output() to see what the command did with it" },
    );
    this.name = "StdinActivityTimeoutError";
    this.status = status;
    this.acceptedBytes = acceptedBytes;
  }
}

// Any other code is `failed`: the machine answered, and refused or could not do it.
const TRANSPORT_KINDS: Readonly<Record<string, Kind>> = {
  worker_down: "unreachable",
  worker_lost: "outcome_unknown",
  machine_unavailable: "outcome_unknown",
  no_reply: "outcome_unknown",
  result_failed: "outcome_unknown",
  indeterminate: "outcome_unknown",
  invoke_deadline: "timeout",
  ledger_mismatch: "usage",
  capability_denied: "auth",
  result_not_found: "not_found",
  artifact_not_found: "not_found",
  unsupported_capability: "unsupported",
  wire_version: "unsupported",
  restart_already_scheduled: "busy",
  exec_slots_full: "busy",
};

const ASK_RESULT =
  "bunshin.resultOf(requestId) tells whether it ran; ask it before you repeat the call";

const TRANSPORT_HINTS: Readonly<Record<string, string>> = {
  worker_lost: ASK_RESULT,
  machine_unavailable: ASK_RESULT,
  no_reply: ASK_RESULT,
  result_failed: ASK_RESULT,
  indeterminate: "it was cut mid-run: read what it changed before you start it again",
  ledger_mismatch: "re-drive the task with the calls it first made, or start a new taskId",
  capability_denied: "detail.code says why; mint a token that allows this call",
  result_not_found: "the result expired or never existed; run the call again",
  invoke_deadline: "bunshin.resultOf(requestId) tells whether it still finished",
};

// bunshin's hub-transport-error.ts.
export class HubTransportError extends BunshinError {
  readonly requestId: string;
  readonly detail: unknown;
  readonly result: unknown;
  constructor(code: string, message: string, requestId = "", detail?: unknown, result?: unknown) {
    const kind = kindFor(code, TRANSPORT_KINDS);
    super(kind, code, `hub transport error [${code}]: ${message}`, {
      hint: TRANSPORT_HINTS[code] ?? NEXT_STEP[kind],
    });
    this.name = "HubTransportError";
    this.requestId = requestId;
    this.detail = detail;
    this.result = result;
  }
}

// bunshin's machine-errors.ts: the `invoke_deadline` wire code, a HubTransportError by descent.
export class InvokeDeadlineError extends HubTransportError {
  constructor(message: string, requestId = "") {
    super("invoke_deadline", message, requestId);
    this.name = "InvokeDeadlineError";
  }
}

// bunshin's durable-result.ts.
export class DurableResultEnvelopeError extends BunshinError {
  readonly reason: string;
  constructor(reason: string, options?: ErrorOptions) {
    super("bug", "durable_result_envelope", `invalid durable result envelope: ${reason}`, {
      hint: NEXT_STEP.bug,
      cause: options?.cause,
    });
    this.name = "DurableResultEnvelopeError";
    this.reason = reason;
  }
}

const directErrors = new WeakSet<Error>();

/** Marks an error bunshin throws as it is, never wrapped in a BunshinSessionError. */
export const direct = <E extends Error>(error: E): E => {
  directErrors.add(error);
  return error;
};

// bunshin wraps no call in a session error: what reaches the caller from its executor (a transport
// error, a bad envelope) or from its capability check is thrown as it is.
const isDirect = (error: unknown): boolean =>
  error instanceof BunshinSessionError ||
  error instanceof HubTransportError ||
  error instanceof DurableResultEnvelopeError ||
  (error instanceof Error && directErrors.has(error));

export const session = async <T>(
  operation: string,
  target: string,
  work: () => Promise<T>,
): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    if (isDirect(error)) throw error;
    throw new BunshinSessionError(operation, target, error);
  }
};
