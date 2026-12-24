import {
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { isRaw, type Raw } from "../src/json.ts";
import { fsError, FsInvokeError, invalidArgs, stringArg } from "../src/bunshin/fs-args.ts";
import { resolveArtifact } from "./artifact-resolve.ts";
import type { ArtifactStore } from "./artifacts.ts";

// bunshin's writeFs with an artifact (machine-sdk handlers-fs-write.ts, handlers-fs-runtime.ts at
// ef8b2205): the bytes are checked first, a final link is refused, and the file is staged beside
// the target and renamed over it, so a failure leaves the old file as it was. Like bunshin's, the
// staged file is opened 0600 and the target takes that mode.

export const ioError = (path: string, cause: unknown): FsInvokeError =>
  new FsInvokeError(
    "io_error",
    `io_error: ${JSON.stringify(path)}: ${cause instanceof Error ? cause.message : String(cause)}`,
    cause,
  );

const errorCode = (error: unknown): unknown =>
  error instanceof Error ? Reflect.get(error, "code") : undefined;

const rejectFinalSymlink = (path: string): void => {
  try {
    if (lstatSync(path).isSymbolicLink()) throw fsError("unsupported_path_kind", path);
  } catch (error) {
    if (error instanceof FsInvokeError) throw error;
    if (errorCode(error) !== "ENOENT") throw ioError(path, error);
  }
};

let staged = 0;

export const atomicWrite = (path: string, bytes: Uint8Array, createParentDirs: boolean): void => {
  if (createParentDirs) mkdirSync(dirname(path), { recursive: true });
  staged += 1;
  const temp = join(dirname(path), `.${basename(path)}.${process.pid}.${staged}.tmp`);
  try {
    const fd = openSync(temp, "w", 0o600);
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
};

const createParentDirsOf = (args: Raw): boolean => {
  const value = args["create_parent_dirs"];
  if (value !== undefined && typeof value !== "boolean") {
    throw invalidArgs("create_parent_dirs must be a boolean");
  }
  return value ?? false;
};

export const artifactWrite =
  (store: ArtifactStore, machineId: string) =>
  async (args: unknown): Promise<unknown> => {
    if (!isRaw(args)) throw invalidArgs("fs.write args must be an object");
    const path = stringArg(args, "path", "fs.write");
    const bytes = await resolveArtifact(store, machineId, args["artifact"]);
    const createParentDirs = createParentDirsOf(args);
    rejectFinalSymlink(path);
    try {
      atomicWrite(path, bytes, createParentDirs);
    } catch (error) {
      throw ioError(path, error);
    }
    return { path, bytesWritten: bytes.byteLength };
  };
