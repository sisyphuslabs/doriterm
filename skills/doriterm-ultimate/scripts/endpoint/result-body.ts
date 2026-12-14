import { canonicalizeJson } from "../src/bunshin/jcs.ts";
import { normalizeOperationArgs } from "../src/bunshin/op-id.ts";
import {
  artifactUrl,
  DURABLE_ENVELOPE,
  INLINE_RESULT_MAX_BYTES,
  type DurableEnvelope,
} from "../src/bunshin/wire.ts";
import type { ArtifactStore } from "./artifacts.ts";

export type ResultBody = { readonly body: string; readonly artifact: string | undefined };

/**
 * A result's canonical JSON, kept inline up to INLINE_RESULT_MAX_BYTES bytes; a larger one is
 * stored as an artifact and the row keeps its envelope (bunshin's DURABLE_INVOKE_INLINE_MAX_BYTES).
 */
export const resultBody = async (
  result: unknown,
  artifacts: ArtifactStore,
  machineId: string,
): Promise<ResultBody> => {
  const json = canonicalizeJson(normalizeOperationArgs(result) ?? null);
  const bytes = new TextEncoder().encode(json);
  if (bytes.length <= INLINE_RESULT_MAX_BYTES) return { body: json, artifact: undefined };
  const sha256 = await artifacts.put(bytes);
  const envelope: DurableEnvelope = {
    bodyArtifact: {
      kind: "artifact",
      sha256,
      size: bytes.length,
      url: artifactUrl(machineId, sha256),
      envelope: DURABLE_ENVELOPE,
    },
  };
  return { body: JSON.stringify(envelope), artifact: sha256 };
};
