import { count, isRaw, rawOf, text } from "../json.ts";
import type { EndpointTransport } from "./endpoint-transport.ts";
import { DurableResultEnvelopeError, HubTransportError } from "./errors.ts";
import {
  ARTIFACT_CHUNK_BYTES,
  ARTIFACT_SCHEME,
  DURABLE_ENVELOPE,
  WIRE_VERSION,
  type ArtifactRef,
  type WireError,
} from "./wire.ts";

// bunshin's durable-result.ts: an envelope names an artifact holding the canonical JSON of a
// result. Its size and digest are checked when it is resolved, never trusted.
const DURABLE_RESULT_MAX_BYTES = 64 * 1024 * 1024;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const ARTIFACT_URL = new RegExp(`^${ARTIFACT_SCHEME}://([A-Za-z0-9_-]+)/artifacts/([0-9a-f]{64})$`);

export type DurableResultStatus =
  | { readonly state: "in-flight" }
  | { readonly state: "terminal"; readonly result: unknown };

/** Whether `value` is a durable result envelope, by bunshin's rule. */
export const isDurableEnvelope = (value: unknown): boolean => {
  if (!isRaw(value)) return false;
  const keys = Object.keys(value);
  const body = value["bodyArtifact"];
  if (keys.length === 1 && isRaw(body) && body["envelope"] === DURABLE_ENVELOPE) return true;
  return keys.length === 2 && value["kind"] === DURABLE_ENVELOPE && "bodyArtifact" in value;
};

export const artifactRefOf = (value: unknown): ArtifactRef | undefined => {
  const raw = rawOf(value);
  const sha256 = text(raw, "sha256");
  const size = count(raw, "size");
  const url = text(raw, "url");
  if (raw["kind"] !== "artifact" || sha256 === undefined || !SHA256_HEX.test(sha256))
    return undefined;
  if (size === undefined || !Number.isSafeInteger(size) || size < 0 || url === undefined) {
    return undefined;
  }
  return { kind: "artifact", sha256, size, url };
};

/** The machine an envelope's artifact lives on, read from its url. */
export const envelopeMachine = (value: unknown): string | undefined =>
  ARTIFACT_URL.exec(artifactRefOf(rawOf(value)["bodyArtifact"])?.url ?? "")?.[1];

export const wireFailure = (error: WireError, requestId: string): HubTransportError =>
  new HubTransportError(
    error.code,
    error.code === "result_not_found" ? "durable result is unknown or expired" : error.message,
    requestId,
    error.data,
  );

export const readArtifact = async (
  transport: EndpointTransport,
  ref: ArtifactRef,
  requestId: string,
): Promise<Uint8Array> => {
  const chunks: Buffer[] = [];
  let read = 0;
  for (;;) {
    const reply = await transport({
      kind: "artifact.read",
      wire: WIRE_VERSION,
      sha256: ref.sha256,
      offset: read,
      length: ARTIFACT_CHUNK_BYTES,
    });
    if (!reply.ok) throw wireFailure(reply.error, requestId);
    if (reply.kind !== "artifact.read") {
      throw new DurableResultEnvelopeError(
        "the machine answered an artifact read with another reply",
      );
    }
    const chunk = Buffer.from(reply.base64, "base64");
    chunks.push(chunk);
    read += chunk.length;
    if (read > ref.size) {
      throw new DurableResultEnvelopeError(
        `artifact size mismatch: expected ${ref.size} bytes but streamed ${read}`,
      );
    }
    if (reply.eof || chunk.length === 0) break;
  }
  return new Uint8Array(Buffer.concat(chunks));
};

/** The value of an envelope, read from the machine's artifact store; any other value as it is. */
export const resolveEnvelope = async (
  transport: EndpointTransport,
  value: unknown,
  requestId = "",
): Promise<unknown> => {
  if (!isDurableEnvelope(value)) return value;
  const ref = artifactRefOf(rawOf(value)["bodyArtifact"]);
  if (ref === undefined) {
    throw new DurableResultEnvelopeError("bodyArtifact must be a valid artifact reference");
  }
  if (ref.size > DURABLE_RESULT_MAX_BYTES) {
    throw new DurableResultEnvelopeError(
      `bodyArtifact exceeds the ${DURABLE_RESULT_MAX_BYTES}-byte requester limit`,
    );
  }
  const body = await readArtifact(transport, ref, requestId);
  if (body.length !== ref.size) {
    throw new DurableResultEnvelopeError(
      `artifact size mismatch: expected ${ref.size} bytes but streamed ${body.length}`,
    );
  }
  const digest = new Bun.CryptoHasher("sha256").update(body).digest("hex");
  if (digest !== ref.sha256) {
    throw new DurableResultEnvelopeError(
      `artifact digest mismatch: expected ${ref.sha256} but streamed ${digest}`,
    );
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch (error) {
    if (error instanceof TypeError || error instanceof SyntaxError) {
      throw new DurableResultEnvelopeError("bodyArtifact must contain valid JSON", {
        cause: error,
      });
    }
    throw error;
  }
};

/** bunshin's fetchDurableResult: a failed op rejects with its wire code, an envelope comes back as it is. */
export const askResult = async (
  transport: EndpointTransport,
  requestId: string,
): Promise<DurableResultStatus> => {
  const reply = await transport({ kind: "result", wire: WIRE_VERSION, requestId, waitMs: 0 });
  if (!reply.ok) throw wireFailure(reply.error, requestId);
  if (reply.kind !== "result" && reply.kind !== "invoke") {
    throw new HubTransportError(
      "result_failed",
      "durable result response was malformed",
      requestId,
    );
  }
  const { outcome } = reply;
  if (outcome.state === "in-flight") return { state: "in-flight" };
  if (!outcome.settled.ok) throw wireFailure(outcome.settled.error, requestId);
  return { state: "terminal", result: outcome.settled.result };
};
