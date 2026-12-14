import { isRaw } from "../src/json.ts";
import { artifactRefOf } from "../src/bunshin/durable-result.ts";
import { FsInvokeError } from "../src/bunshin/fs-args.ts";
import { sha256 } from "../src/bunshin/tree.ts";
import { artifactUrl } from "../src/bunshin/wire.ts";
import type { ArtifactStore } from "./artifacts.ts";

// bunshin's downloadArtifact (machine-sdk handlers-fs-write.ts at ef8b2205), which fs.write uses:
// the same codes and messages, with this machine's store in place of a fetch.
const malformed = (message: string): FsInvokeError => new FsInvokeError("malformed_input", message);

const artifactError = (message: string): FsInvokeError =>
  new FsInvokeError("artifact_offload_failed", `artifact_offload_failed: ${message}`);

export const resolveArtifact = async (
  store: ArtifactStore,
  machineId: string,
  value: unknown,
): Promise<Uint8Array> => {
  if (!isRaw(value)) throw malformed("fs.write args.artifact must be an object");
  const ref = artifactRefOf(value);
  if (ref === undefined || ref.url === "") throw malformed("fs.write args.artifact is malformed");
  if (ref.url !== artifactUrl(machineId, ref.sha256)) {
    throw artifactError(`${ref.url} is not in this machine's artifact store`);
  }
  const bytes = await store.bytes(ref.sha256);
  if (bytes === undefined) throw artifactError(`artifact not found: ${ref.sha256}`);
  if (bytes.byteLength !== ref.size) {
    throw artifactError(
      `artifact size mismatch: expected ${ref.size}, received ${bytes.byteLength}`,
    );
  }
  const actual = sha256(bytes);
  if (actual !== ref.sha256) {
    throw artifactError(`artifact digest mismatch: expected ${ref.sha256}, received ${actual}`);
  }
  return bytes;
};
