import { toBase64 } from "../json.ts";
import { wireFailure } from "./durable-result.ts";
import type { EndpointTransport } from "./endpoint-transport.ts";
import { HubTransportError } from "./errors.ts";
import { sha256 } from "./tree.ts";
import { ARTIFACT_CHUNK_BYTES, artifactUrl, WIRE_VERSION, type ArtifactRef } from "./wire.ts";

/**
 * Places `bytes` in a machine's artifact store, ARTIFACT_CHUNK_BYTES at a time, and names them. The
 * store checks the size and SHA-256 before the artifact is readable; one it already holds is not
 * sent again.
 */
export const uploadArtifact = async (
  transport: EndpointTransport,
  machineId: string,
  bytes: Uint8Array,
): Promise<ArtifactRef> => {
  const digest = sha256(bytes);
  const size = bytes.length;
  for (let offset = 0; ;) {
    const chunk = bytes.subarray(offset, offset + ARTIFACT_CHUNK_BYTES);
    const reply = await transport({
      kind: "artifact.put",
      wire: WIRE_VERSION,
      sha256: digest,
      size,
      offset,
      base64: toBase64(chunk),
      final: offset + chunk.length >= size,
    });
    if (!reply.ok) throw wireFailure(reply.error, "");
    if (reply.kind !== "artifact.put") {
      throw new HubTransportError(
        "invocation_failed",
        "the machine answered an artifact upload with another reply",
      );
    }
    if (reply.stored)
      return { kind: "artifact", sha256: digest, size, url: artifactUrl(machineId, digest) };
    if (offset + chunk.length >= size) {
      throw new HubTransportError(
        "artifact_mismatch",
        `the machine took ${reply.received} of ${size} bytes and stored nothing`,
      );
    }
    offset += chunk.length;
  }
};
