import { createHash } from "node:crypto";
import type { BunshinOptions } from "../../src/bunshin/client.ts";
import type { Schedule } from "../../src/schedule.ts";
import { canonicalizeJson } from "../../src/bunshin/jcs.ts";
import type { EndpointTransport } from "../../src/bunshin/endpoint-transport.ts";
import { fakeEventLog } from "./fake-event-log.ts";
import { localCore } from "./local-core.ts";
import {
  artifactUrl,
  DURABLE_ENVELOPE,
  type DurableEnvelope,
  type EndpointReply,
  type EndpointRequest,
  type InvokeRequest,
  type Settled,
  type WireError,
  type WorkerInfo,
} from "../../src/bunshin/wire.ts";

/** An op the fake runs: its value, or a WireError it settles with. */
export type FakeOp = (args: unknown) => unknown;

export class FakeOpError {
  readonly error: WireError;
  constructor(error: WireError) {
    this.error = error;
  }
}

type Pending = { polls: number; readonly settled: Settled };

/**
 * An endpoint in memory. Its clock is virtual: a result request that finds nothing settled moves
 * the clock by its waitMs, as a real wait would, and answers in-flight.
 */
export const fakeEndpoint = (
  machineId: string,
  ops: Readonly<Record<string, FakeOp>> = {},
  options: {
    readonly polls?: number;
    readonly chunkBytes?: number;
    /** Each result request waits for this before it is answered. */
    readonly holdResults?: () => Promise<void>;
    /** Answers a token.mint request; without it the fake has no issuer. */
    readonly mint?: (input: unknown) => EndpointReply;
    /** A refusal an invoke earns before it runs, as the endpoint's token check answers one. */
    readonly refuse?: (request: InvokeRequest) => WireError | undefined;
  } = {},
) => {
  const clock = { now: 1_000_000 };
  const requests: EndpointRequest[] = [];
  const results = new Map<string, Pending>();
  const artifacts = new Map<string, Uint8Array>();
  const uploads = new Map<string, Buffer>();
  const listeners: ((request: EndpointRequest) => void)[] = [];
  const worker: WorkerInfo = {
    pid: 4242,
    tree: "0".repeat(16),
    wire: 1,
    startedAtMs: 1,
    machineId,
  };
  let fault: ((request: EndpointRequest) => Error | undefined) | undefined;
  const events = fakeEventLog(() => clock.now);

  const run = (op: string, args: unknown): Settled => {
    const handler = ops[op];
    if (handler === undefined) {
      return { ok: false, error: { code: "unsupported_capability", message: `no ${op}` } };
    }
    try {
      return { ok: true, result: handler(args) };
    } catch (thrown) {
      if (thrown instanceof FakeOpError) return { ok: false, error: thrown.error };
      throw thrown;
    }
  };

  const answer = (requestId: string, kind: "invoke" | "result", waitMs: number): EndpointReply => {
    const pending = results.get(requestId);
    if (pending === undefined) {
      return { ok: false, error: { code: "result_not_found", message: "no such request" } };
    }
    if (pending.polls > 0) {
      pending.polls -= 1;
      clock.now += waitMs;
      return { ok: true, kind, requestId, outcome: { state: "in-flight" }, worker };
    }
    return {
      ok: true,
      kind,
      requestId,
      outcome: { state: "terminal", settled: pending.settled },
      worker,
    };
  };

  const transport: EndpointTransport = async (request) => {
    requests.push(request);
    for (const listener of listeners.splice(0)) listener(request);
    const failure = fault?.(request);
    if (failure !== undefined) throw failure;
    if (request.kind === "ping") return { ok: true, kind: "ping", worker };
    if (request.kind === "token.mint") {
      return (
        options.mint?.(request.input) ?? {
          ok: false,
          error: { code: "unsupported_capability", message: "no issuer" },
        }
      );
    }
    if (request.kind === "invoke") {
      const refusal = options.refuse?.(request);
      if (refusal !== undefined) return { ok: false, error: refusal };
      results.set(request.requestId, {
        polls: options.polls ?? 0,
        settled: run(request.op, request.args),
      });
      return answer(request.requestId, "invoke", request.waitMs);
    }
    if (request.kind === "result") {
      await options.holdResults?.();
      return answer(request.requestId, "result", request.waitMs);
    }
    if (request.kind === "events.read") return events.read(request);
    if (request.kind === "artifact.put") {
      const held = uploads.get(request.sha256) ?? Buffer.alloc(0);
      const { offset } = request;
      if (offset > held.length) {
        const message = `artifact.put chunk at offset ${offset}, but the upload holds ${held.length} bytes`;
        return { ok: false, error: { code: "artifact_offset", message } };
      }
      const chunk = Buffer.from(request.base64, "base64");
      const whole = Buffer.concat([
        held.subarray(0, offset),
        chunk,
        held.subarray(offset + chunk.length),
      ]);
      uploads.set(request.sha256, whole);
      if (request.final) artifacts.set(request.sha256, new Uint8Array(whole));
      return { ok: true, kind: "artifact.put", received: whole.length, stored: request.final };
    }
    const bytes = artifacts.get(request.sha256);
    if (bytes === undefined) {
      return { ok: false, error: { code: "artifact_not_found", message: request.sha256 } };
    }
    const length = Math.min(request.length, options.chunkBytes ?? request.length);
    const chunk = bytes.subarray(request.offset, request.offset + length);
    return {
      ok: true,
      kind: "artifact.read",
      base64: Buffer.from(chunk).toString("base64"),
      size: chunk.length,
      eof: request.offset + chunk.length >= bytes.length,
    };
  };

  // A pause moves the clock and is over, as a wait on the machine does.
  const schedule: Schedule = (ms, fire) => {
    clock.now += ms;
    fire();
    return () => undefined;
  };

  return {
    transport,
    schedule,
    factory: () => transport,
    requests,
    artifacts,
    clock,
    /** The machine's event log: publish to it, and watch the reads it answers. */
    events,
    /** Stores a value as an artifact and hands back the envelope that names it. */
    envelope: (
      value: unknown,
      alter: { readonly size?: number; readonly sha256?: string } = {},
    ) => {
      const bytes = new TextEncoder().encode(canonicalizeJson(value));
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      artifacts.set(alter.sha256 ?? sha256, bytes);
      const envelope: DurableEnvelope = {
        bodyArtifact: {
          kind: "artifact",
          sha256: alter.sha256 ?? sha256,
          size: alter.size ?? bytes.length,
          url: artifactUrl(machineId, alter.sha256 ?? sha256),
          envelope: DURABLE_ENVELOPE,
        },
      };
      return envelope;
    },
    /** Resolves with the next request the endpoint receives. */
    nextRequest: (): Promise<EndpointRequest> =>
      new Promise((resolve) => {
        listeners.push(resolve);
      }),
    /** From now on, a request `fail` names throws the error it returns instead of being answered. */
    failWhen: (fail: (request: EndpointRequest) => Error | undefined): void => {
      fault = fail;
    },
  };
};

export const SHELL = {
  signal: null,
  stderr: "",
  stdout: "remote\n",
  exitCode: 0,
  timedOut: false,
  truncated: false,
  durationMs: 1,
};

/** A local core whose machine "box" (id core-box) has this fake as its executor. */
export const boxWith = async (
  ops: Readonly<Record<string, FakeOp>>,
  polls = 0,
  options: BunshinOptions = {},
) => {
  const endpoint = fakeEndpoint("core-box", ops, { polls });
  const core = localCore(
    [{ name: "box" }],
    {},
    {
      executor: "auto",
      transport: endpoint.factory,
      now: () => endpoint.clock.now,
      schedule: endpoint.schedule,
      ...options,
    },
  );
  return { core, endpoint, box: await core.bunshin.machines.get("box") };
};

export const invokes = (requests: readonly EndpointRequest[]): InvokeRequest[] =>
  requests.filter((request): request is InvokeRequest => request.kind === "invoke");

export const caught = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => "resolved",
    (error: unknown) => error,
  );
