import { CapabilityUnavailableError } from "../src/bunshin/errors.ts";
import type {
  ArtifactReadRequest,
  EndpointReply,
  InvokeRequest,
  WireError,
  WorkerInfo,
} from "../src/bunshin/wire.ts";
import { parseJson, toBase64 } from "../src/json.ts";
import { artifactPut } from "./artifact-put.ts";
import type { ArtifactStore } from "./artifacts.ts";
import type { EventsReader } from "./events-read.ts";
import type { Handlers } from "./handlers.ts";
import type { Ledger } from "./ledger.ts";
import { parseRequest } from "./request.ts";
import { RestartInvokeError, type RestartGate } from "./restart.ts";
import type { TokenGate } from "./tokens/gate.ts";

export type DispatchDeps = {
  readonly ledger: Ledger;
  readonly artifacts: ArtifactStore;
  readonly handlers: Handlers;
  readonly restart: RestartGate;
  readonly worker: WorkerInfo;
  readonly tokens: TokenGate;
  /** The machine's event feed; without one, events.read is refused. */
  readonly events?: EventsReader;
};

/** A reply and what to do once it was written (`sent`) or could not be (`!sent`). */
export type Answer = { readonly reply: EndpointReply; readonly flushed?: (sent: boolean) => void };

const refuse = (error: WireError): Answer => ({ reply: { ok: false, error } });

const unsupported = (op: string): WireError => {
  const error = new CapabilityUnavailableError(op, "this endpoint has no handler for it");
  return { code: "unsupported_capability", name: error.name, message: error.message };
};

export const dispatcher = (deps: DispatchDeps) => {
  const { ledger, worker } = deps;

  const restart = (request: InvokeRequest): Answer => {
    try {
      const result = deps.restart.prepare(request.args, request.requestId);
      return {
        reply: {
          ok: true,
          kind: "invoke",
          requestId: request.requestId,
          outcome: { state: "terminal", settled: { ok: true, result } },
          worker,
        },
        flushed: (sent) => deps.restart.finish(request.requestId, sent),
      };
    } catch (error) {
      if (!(error instanceof RestartInvokeError)) throw error;
      return refuse({ code: error.code, name: error.name, message: error.message });
    }
  };

  const invoke = async (request: InvokeRequest): Promise<Answer> => {
    // A denied call leaves no ledger row and runs nothing, agent.restart included. A call without a
    // token runs with the owner's authority and reaches the ledger in the same tick.
    let { args } = request;
    if (request.capabilityToken !== undefined) {
      const admission = await deps.tokens.admit(request);
      if ("error" in admission) return refuse(admission.error);
      args = admission.args;
    }
    // bunshin runs agent.restart outside its durable path: it is never ledgered.
    if (request.op === "agent.restart") return restart(request);
    const handler = deps.handlers.get(request.op);
    if (handler === undefined) return refuse(unsupported(request.op));
    const admitted = await ledger.invoke(request, () => handler(args));
    if (!admitted.ok) return refuse(admitted.error);
    const { requestId } = request;
    return { reply: { ok: true, kind: "invoke", requestId, outcome: admitted.outcome, worker } };
  };

  const artifactRead = async (request: ArtifactReadRequest): Promise<Answer> => {
    const chunk = await deps.artifacts.read(request.sha256, request.offset, request.length);
    if (chunk === undefined) {
      return refuse({
        code: "artifact_not_found",
        message: `artifact not found: ${request.sha256}`,
      });
    }
    const eof = Math.min(request.offset, chunk.size) + chunk.bytes.length >= chunk.size;
    return {
      reply: {
        ok: true,
        kind: "artifact.read",
        base64: toBase64(chunk.bytes),
        size: chunk.size,
        eof,
      },
    };
  };

  return async (line: string): Promise<Answer> => {
    const request = parseRequest(parseJson(line));
    if ("code" in request) return refuse(request);
    if (request.kind === "invoke") return invoke(request);
    if (request.kind === "artifact.read") return artifactRead(request);
    if (request.kind === "artifact.put") return { reply: artifactPut(deps.artifacts, request) };
    if (request.kind === "ping") return { reply: { ok: true, kind: "ping", worker } };
    if (request.kind === "token.mint") return { reply: await deps.tokens.mint(request) };
    if (request.kind === "events.read") {
      if (deps.events === undefined) return refuse(unsupported("events.read"));
      return { reply: await deps.events.read(request) };
    }
    const outcome = await ledger.result(request.requestId, request.waitMs);
    if (outcome === undefined) {
      return refuse({
        code: "result_not_found",
        message: `no result for request ${request.requestId}`,
      });
    }
    const { requestId } = request;
    return { reply: { ok: true, kind: "result", requestId, outcome, worker } };
  };
};

export type Dispatch = ReturnType<typeof dispatcher>;
