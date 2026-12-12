import { toBase64, type Raw } from "../json.ts";
import { readBytes } from "./files.ts";
import { FsInvokeError, fsError, invalidArgs, limitArg, READ_LIMIT, stringArg } from "./fs-args.ts";
import { stat, type Stat } from "./fs-info.ts";
import { must, pathArg, type Remote } from "./remote.ts";

const CHUNK = 4 * 1024 * 1024;

const offloadOf = (args: Raw): "auto" | "never" => {
  const offload = args["offload"];
  if (offload === undefined) return "auto";
  if (typeof offload !== "string") throw invalidArgs("offload must be a string");
  if (offload !== "auto" && offload !== "never") {
    throw invalidArgs("fs.read args.offload must be auto or never");
  }
  return offload;
};

// fs-info's stat names a missing path with an ENOENT message, as node's own stat does.
const statOf = (remote: Remote, path: string): Promise<Stat> =>
  stat(remote, path).catch((error: unknown) => {
    if (error instanceof Error && error.message.startsWith("ENOENT:")) {
      throw new FsInvokeError("missing_path", "path does not exist", error);
    }
    throw error;
  });

/** `length` bytes from `offset`, read in pieces hc returns whole; the rest of the file is not read. */
const readRange = async (
  remote: Remote,
  path: string,
  offset: number,
  length: number,
): Promise<Buffer> => {
  const pieces = await Promise.all(
    Array.from({ length: Math.ceil(length / CHUNK) }, async (_, index) => {
      const start = offset + index * CHUNK;
      const size = Math.min(CHUNK, offset + length - start);
      const ran = await must(remote, `tail -c +${start + 1} ${pathArg(path)} | head -c ${size}`);
      if (ran.bytes.length !== size) {
        throw new Error(
          `read ${ran.bytes.length} of ${size} bytes: the file changed while it was read`,
        );
      }
      return ran.bytes;
    }),
  );
  return Buffer.concat(pieces);
};

/**
 * bunshin's fs.read (machine-sdk handlers-fs.ts). Above `limit_bytes` it answers the first
 * floor(limit / 2) bytes and the last limit - floor(limit / 2). The caller-side path has no
 * artifact store, so `offload: "auto"` reads inline where bunshin would offload a file over 1 MiB.
 */
export const fsRead = async (remote: Remote, args: Raw) => {
  const path = stringArg(args, "path", "fs.read");
  const limit = limitArg(args, READ_LIMIT);
  offloadOf(args);
  const info = await statOf(remote, path);
  if (info.kind !== "file") throw fsError("unsupported_path_kind", path);
  const common = { path, sizeBytes: info.sizeBytes, readonly: info.readonly };
  if (info.sizeBytes <= limit) {
    const bytes = await readBytes(remote, path, { limitBytes: limit });
    return {
      ...common,
      truncated: false,
      bytes: { kind: "full", base64: toBase64(bytes) },
    } as const;
  }
  const headLength = Math.floor(limit / 2);
  const tailLength = limit - headLength;
  const [head, tail] = await Promise.all([
    readRange(remote, path, 0, headLength),
    readRange(remote, path, info.sizeBytes - tailLength, tailLength),
  ]);
  return {
    ...common,
    truncated: true,
    bytes: { kind: "truncated", head: head.toString("base64"), tail: tail.toString("base64") },
  } as const;
};
