// What the SDK and the endpoint say to each other. The SDK sends one request as one JSON line on
// the stdin of `bun <tree>/endpoint/main.ts call`, started through hc `machine.exec`, and reads one
// reply as one JSON line from its stdout. `call` forwards the line to the worker's unix socket and
// the worker's answer back. Both sides import this file; `endpoint/` imports `src/`, never the
// other way round.

export const WIRE_VERSION = 1;

/** The folder under `${XDG_STATE_HOME:-$HOME/.local/state}` that holds everything on a machine. */
export const STATE_FOLDER = "herdr-bunshin";
export const ENDPOINT_FOLDER = "endpoint";
/** `$HERDR_BUNSHIN_SOCKETS` moves the sockets to a short folder (a unix socket path is capped). */
export const SOCKETS_ENV = "HERDR_BUNSHIN_SOCKETS";
export const WORKER_SOCKET = "worker.sock";
export const WORKER_TERMINAL = "herdr-bunshin";
export const WORKER_LABEL = "herdr-bunshin";
/** The worker leaves with this code to be started again by its supervisor loop. */
export const RESTART_EXIT_CODE = 75;
export const RESTART_DELAY_MS = 1000;

/** bunshin's `DURABLE_INVOKE_INLINE_MAX_BYTES`: a larger result travels as an artifact. */
export const INLINE_RESULT_MAX_BYTES = 65_536;
/** bunshin keeps a settled result for 24 h. */
export const SETTLED_RETENTION_MS = 86_400_000;
/**
 * How long a call waits for a free exec slot, at the caller and again at the worker. Longer than a
 * caller holds its own slot while it waits (HOLD_MS in executor-invoke.ts).
 */
export const SLOT_WAIT_MS = 5_000;
export const ARTIFACT_CHUNK_BYTES = 4 * 1024 * 1024;
/** hc ends a `machine.exec` at 600 s, so one call waits for a settlement at most this long. */
export const CALL_WAIT_MAX_MS = 540_000;
export const DURABLE_ENVELOPE = "durable-result-envelope-v1";
export const ARTIFACT_SCHEME = "herdr-bunshin";

export type OpEffect = "read" | "mutate";

/** The codes an endpoint reply can carry. A code the list lacks is a bug in the endpoint. */
export const WIRE_ERRORS = [
  /** No worker took the request. */
  "worker_down",
  /** A worker took the request and went away before it answered. */
  "worker_lost",
  "wire_version",
  "malformed_request",
  "unsupported_capability",
  "invocation_failed",
  "indeterminate",
  /** The machine's core had no free exec slot for the op, which ran nothing. */
  "exec_slots_full",
  "ledger_mismatch",
  "capability_denied",
  "result_not_found",
  "artifact_not_found",
  "restart_already_scheduled",
  "restart_binary_unexecutable",
  "invalid_request",
  "artifact_mismatch",
  "artifact_offset",
] as const;
export type WireErrorCode = (typeof WIRE_ERRORS)[number];

export type WireError = {
  readonly code: WireErrorCode;
  readonly message: string;
  /** For `invocation_failed`: the class name of the error the op threw, so the SDK can rebuild it. */
  readonly name?: string;
  readonly data?: unknown;
};

export type InvokeRequest = {
  readonly kind: "invoke";
  readonly wire: number;
  readonly requestId: string;
  readonly op: string;
  /** Left out when the call has no arguments; bunshin hashes that as its `absent` marker. */
  readonly args?: unknown;
  readonly taskId: string;
  readonly opSeq: number;
  readonly opId: string;
  readonly effect: OpEffect;
  /** True when a `withTask` machine sent it: the `(taskId, opSeq)` slot check applies. */
  readonly taskScoped: boolean;
  readonly capabilityToken?: string;
  /** How long this call waits for the op to settle before it answers `in-flight`. */
  readonly waitMs: number;
};

export type ResultRequest = {
  readonly kind: "result";
  readonly wire: number;
  readonly requestId: string;
  /** Zero answers at once; above zero waits that long for a settlement. */
  readonly waitMs: number;
};

export type ArtifactReadRequest = {
  readonly kind: "artifact.read";
  readonly wire: number;
  readonly sha256: string;
  readonly offset: number;
  readonly length: number;
};

/** One chunk of an upload into the store; the artifact is readable once a `final` chunk verified it. */
export type ArtifactPutRequest = {
  readonly kind: "artifact.put";
  readonly wire: number;
  readonly sha256: string;
  readonly size: number;
  readonly offset: number;
  readonly base64: string;
  readonly final: boolean;
};

export type PingRequest = { readonly kind: "ping"; readonly wire: number };

/**
 * bunshin's `mintCapabilityToken` input, minted by the machine's own issuer key for itself. Only the
 * owner mints: a request that carries a token is refused (`capability_denied`), a bad input answers
 * `invalid_request` as bunshin's hub does.
 */
export type MintRequest = {
  readonly kind: "token.mint";
  readonly wire: number;
  readonly input: unknown;
  readonly capabilityToken?: string;
};

/** The topics an executor publishes; `device` is seen by the client, never logged on a machine. */
export type LoggedTopic = "job" | "message";

/** One event of a machine's log; `seq` rises by one per event on that machine and is never reused. */
export type LoggedEvent = {
  readonly seq: number;
  readonly topic: LoggedTopic;
  readonly at: number;
  readonly payload: unknown;
};

export type EventsReadRequest = {
  readonly kind: "events.read";
  readonly wire: number;
  /** Left out to learn the head only; else the events after this seq. */
  readonly afterSeq?: number;
  readonly limit: number;
  /** How long the call waits for an event after `afterSeq` before it answers none. */
  readonly waitMs: number;
};

export type EndpointRequest =
  | InvokeRequest
  | ResultRequest
  | ArtifactReadRequest
  | ArtifactPutRequest
  | PingRequest
  | EventsReadRequest
  | MintRequest;

export type WorkerInfo = {
  readonly pid: number;
  /** The hash16 of the code tree the worker runs. */
  readonly tree: string;
  readonly wire: number;
  readonly startedAtMs: number;
  /** The id of the hc core beside the worker: bunshin's machine id for this machine. */
  readonly machineId: string;
};

export type Outcome =
  { readonly state: "in-flight" } | { readonly state: "terminal"; readonly settled: Settled };

export type Settled =
  | { readonly ok: true; readonly result: unknown }
  | { readonly ok: false; readonly error: WireError };

export type ArtifactRef = {
  readonly kind: "artifact";
  readonly sha256: string;
  readonly size: number;
  readonly url: string;
};

/** The artifact holds the canonical JSON of the result. */
export type DurableEnvelope = {
  readonly bodyArtifact: ArtifactRef & { readonly envelope: typeof DURABLE_ENVELOPE };
};

export type EndpointReply =
  | {
      readonly ok: true;
      readonly kind: "invoke" | "result";
      readonly requestId: string;
      readonly outcome: Outcome;
      readonly worker: WorkerInfo;
    }
  | {
      readonly ok: true;
      readonly kind: "artifact.read";
      readonly base64: string;
      readonly size: number;
      readonly eof: boolean;
    }
  | {
      readonly ok: true;
      readonly kind: "artifact.put";
      /** The bytes the upload holds; `stored` once the artifact is in the store. */
      readonly received: number;
      readonly stored: boolean;
    }
  | { readonly ok: true; readonly kind: "ping"; readonly worker: WorkerInfo }
  | {
      readonly ok: true;
      readonly kind: "token.mint";
      readonly token: string;
      readonly expiry: number;
    }
  | {
      readonly ok: true;
      readonly kind: "events.read";
      readonly head: number;
      /** The cursor fell out of what the log keeps: `events` start at the oldest kept. */
      readonly gap: boolean;
      readonly events: readonly LoggedEvent[];
    }
  | { readonly ok: false; readonly error: WireError };

const REQUEST_ID = /^hb1\.([A-Za-z0-9_-]+)\.([0-9a-f-]{36})$/;

/** A request id names the machine that holds its result, so `resultOf` knows where to ask. */
export const requestIdFor = (machineId: string, uuid: string): string => `hb1.${machineId}.${uuid}`;

export const machineOfRequest = (requestId: string): string | undefined =>
  REQUEST_ID.exec(requestId)?.[1];

export const artifactUrl = (machineId: string, sha256: string): string =>
  `${ARTIFACT_SCHEME}://${machineId}/artifacts/${sha256}`;
