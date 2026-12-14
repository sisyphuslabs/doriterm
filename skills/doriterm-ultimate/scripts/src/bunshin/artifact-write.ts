import { count, rawOf, text, toBase64 } from "../json.ts";
import { uploadArtifact } from "./artifact-upload.ts";
import { HubTransportError } from "./errors.ts";
import type { Executor } from "./executor.ts";
import { bytesOf, isHandle, type ReadHandle } from "./files.ts";
import type { Remote } from "./remote.ts";
import { INLINE_RESULT_MAX_BYTES } from "./wire.ts";

/** bunshin's protocol feature for fs.write by artifact reference (protocol mesh.ts). */
export const ARTIFACT_WRITE_FEATURE = "artifact-write";

export type WriteResult = { readonly path: string; readonly bytesWritten: number };

const writeResultOf = (value: unknown): WriteResult => {
  const raw = rawOf(value);
  const path = text(raw, "path");
  const bytesWritten = count(raw, "bytesWritten");
  if (path === undefined || bytesWritten === undefined) {
    throw new HubTransportError("invocation_failed", "fs.write answered without path and size");
  }
  return { path, bytesWritten };
};

/**
 * fs.write on a machine's executor. Content up to INLINE_RESULT_MAX_BYTES travels as base64 in the
 * call, as bunshin's does; larger content and a ReadHandle go to the machine's artifact store first
 * and the call names them, so the machine checks the bytes before it replaces the file.
 */
export const writeOnExecutor = async (
  executor: Executor,
  remote: Remote,
  machineId: string,
  write: {
    readonly path: string;
    readonly content: string | Uint8Array | ReadHandle;
    readonly createParentDirs: boolean;
  },
): Promise<WriteResult> => {
  const bytes = await bytesOf(write.content);
  const body =
    bytes.length <= INLINE_RESULT_MAX_BYTES && !isHandle(write.content)
      ? { bytes: toBase64(bytes) }
      : {
          artifact: await uploadArtifact(
            executor.transportFor(remote, machineId),
            machineId,
            bytes,
          ),
        };
  const args = { path: write.path, ...body, create_parent_dirs: write.createParentDirs };
  return writeResultOf(await executor.invoke(remote, machineId, "fs.write", args));
};
