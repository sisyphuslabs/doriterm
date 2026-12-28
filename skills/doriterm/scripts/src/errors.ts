import {
  isCanonicalKind,
  isRetryable,
  kindFor,
  KINDS,
  NEXT_STEP,
  type Fail,
  type Kind,
} from "./dialect/kinds.ts";

export type { Kind } from "./dialect/kinds.ts";
export { NEXT_STEP } from "./dialect/kinds.ts";

// Every precise code the SDK itself raises; it is the error's `code`. A code chosen by the core
// (not_found, conflict, edit_failed, ...) passes through coreError and is not listed here.
export type SdkCode =
  // talking to the core and the host
  | "hc_unreachable" // nothing answers on the core's socket
  | "hc_denied" // this process may not open the core's socket
  | "hc_timeout" // the core gave no reply in time
  | "hc_failed" // the connection closed before a reply
  | "hc_error" // the core failed without naming a kind
  | "host_unreachable" // nothing answers on the host's control socket
  | "host_denied" // this process may not open the host's control socket
  | "host_timeout"
  | "host_failed"
  | "host_refused" // the host answered with an error
  | "bad_reply" // a reply did not have the documented shape
  | "unsupported" // the running core has no such method
  | "needs_hc" // the core here or the machine there predates a capability (net, browser)
  | "hc_stream_lost" // the core ended an event stream the consumer had not closed
  | "host_state_corrupt" // a host state file could not be read as what it should hold
  | "socket_unreachable" // nothing listens on a unix socket; the caller names its peer
  | "socket_denied" // this process may not open a unix socket; the caller names its peer
  | "hc_config" // hc's config.toml could not be read the way hc reads it
  // machines and terminals
  | "machine_unknown"
  | "exec_slots_full" // the machine's core already runs as many execs as it allows
  | "still_starting" // the program's first output has not settled; nothing was typed
  | "already_restored" // the program of a stopped session runs again, or another caller starts it
  | "occupant_mismatch" // the terminal no longer holds the occupant a send expected
  | "conversation_changed" // its agent is in another conversation than a send expected
  | "conversation_unknown" // a send expected a conversation, and which one it is cannot be known
  | "protected" // a person opened the terminal
  | "person_only" // a person answers it in the app
  | "live" // the terminal still runs where only an ended one will do
  | "too_large" // a result did not fit and was not returned cut
  | "file_unreadable" // a file on this machine exists and cannot be read
  | "file_changed" // a file changed while it was read in parts
  | "timeout" // a fanout callback did not finish within its timeoutSeconds
  // agents waiting on a person
  | "not_open" // the request was answered or left meanwhile; nothing was sent
  | "unknown_target" // no agent waiting on a person answers to that name
  | "not_delivered" // the session's own send path refused the answer
  | "records_unreadable" // a machine's omo session records could not be read
  | "not_closed" // an answer was delivered but its request still reads open
  | "held" // an answer was delivered but the session holds it until the person releases it
  | "threads_unlisted" // omo's thread SDK could not list a machine's threads
  // the window
  | "missing"
  | "ambiguous"
  | "not_empty"
  | "op_conflict" // a recorded step no longer fits the document
  | "nothing_to_undo"
  | "nothing_to_redo"
  | "journal"
  | "config"
  // the mesh
  | "no_mesh"
  | "not_written" // the host did not write the approved change
  | "unreachable" // the core could not log in to the enrollment target
  | "host_unreadable" // the host, here or on the enrollment target, did not tell its mesh state
  | "other_mesh"
  | "root_target"
  | "enroll_failed"
  // callers and invariants
  | "usage"
  | "unexpected_variant";

// The kind of each code that is not itself a kind (#24, section 6). Any other code is `failed`.
const KIND_OF_CODE: Readonly<Record<string, Kind>> = {
  hc_unreachable: "unreachable",
  host_unreachable: "unreachable",
  socket_unreachable: "unreachable",
  hc_denied: "auth",
  host_denied: "auth",
  socket_denied: "auth",
  unavailable: "unreachable",
  hc_stream_lost: "unreachable",
  missing: "not_found",
  needs_hc: "unsupported",
  needs_update: "unsupported",
  machine_unknown: "not_found",
  // The request was sent, so the other side may have carried it out.
  hc_failed: "outcome_unknown",
  host_failed: "outcome_unknown",
  hc_timeout: "timeout",
  host_timeout: "timeout",
  conflict: "busy",
  exec_slots_full: "busy",
  still_starting: "busy",
  file_changed: "busy",
  file_unreadable: "wrong_state",
  op_conflict: "wrong_state",
  not_shared: "wrong_state",
  not_allowed: "wrong_state",
  shared_host: "wrong_state",
  already_restored: "wrong_state",
  occupant_mismatch: "wrong_state",
  conversation_changed: "wrong_state",
  conversation_unknown: "wrong_state",
  blocked: "wrong_state",
  status_mismatch: "wrong_state",
  finished: "wrong_state",
  not_open: "wrong_state",
  person_only: "wrong_state",
  not_closed: "outcome_unknown",
  held: "wrong_state",
  unknown_target: "not_found",
  live: "wrong_state",
  not_empty: "wrong_state",
  nothing_to_undo: "wrong_state",
  nothing_to_redo: "wrong_state",
  no_mesh: "wrong_state",
  other_mesh: "wrong_state",
  ambiguous: "usage",
  config: "usage",
  root_target: "usage",
  edit_failed: "usage",
  not_text: "usage",
  invalid_params: "usage",
  unknown_option: "usage",
  bad_options: "usage",
  wrong_name: "usage",
  bad_journal: "bug",
  bad_reply: "bug",
  journal: "bug",
  host_state_corrupt: "bug",
  unexpected_variant: "bug",
};

export class DoritermError extends Error {
  readonly kind: Kind;
  readonly code: string;
  readonly hint: string;
  readonly retryable: boolean;

  constructor(code: SdkCode, message: string, hint: string);
  constructor(code: string, message: string, hint: string, from: "core" | Kind);
  constructor(code: string, message: string, hint: string, from?: "core" | Kind) {
    super(message);
    this.name = "DoritermError";
    this.code = code;
    this.kind = from === undefined || from === "core" ? kindFor(code, KIND_OF_CODE) : from;
    this.hint = hint;
    this.retryable = isRetryable(this.kind);
  }
}

/** The hint of a reply of the wrong shape: one side is older than the other, or this is a bug. */
export const REPORT_HC =
  "check that hc and this skill are both current (hc --version), then report it";

/**
 * An error whose code the core chose; its kind follows from the code. A core that gave no hint
 * leaves the kind's next step.
 */
export const coreError = (code: string, message: string, hint?: string): DoritermError =>
  new DoritermError(code, message, hint ?? NEXT_STEP[kindFor(code, KIND_OF_CODE)], "core");

/** A machine name the core does not know, with the names it does when they were read. */
export const unknownMachine = (name: string, known?: readonly string[]): DoritermError =>
  new DoritermError(
    "machine_unknown",
    known === undefined
      ? `no machine named ${name}`
      : `no machine named ${name}; known: ${known.join(", ")}`,
    "dt.machines.list() names every machine",
  );

/** How the dialect helpers make a DoritermError. */
export const fail: Fail = (kind, code, message, hint) =>
  new DoritermError(code, message, hint, kind);

/** Whether `error` is a DoritermError of `kind`; a name that is no kind is refused as usage. */
export const isKind = (error: unknown, kind: Kind): error is DoritermError => {
  if (!isCanonicalKind(kind)) {
    throw fail(
      "usage",
      "unknown_kind",
      `${String(kind)} is no error kind`,
      `it is one of ${KINDS.join(", ")}`,
    );
  }
  return error instanceof DoritermError && error.kind === kind;
};

/** Whether `error` is a DoritermError whose precise code is `code`. */
export const hasCode = (error: unknown, code: string): error is DoritermError =>
  error instanceof DoritermError && error.code === code;

export const assertNever = (value: never): never => {
  throw new DoritermError(
    "unexpected_variant",
    `unexpected variant: ${JSON.stringify(value)}`,
    NEXT_STEP.bug,
  );
};
