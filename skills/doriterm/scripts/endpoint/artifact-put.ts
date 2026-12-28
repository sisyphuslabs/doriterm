import { closeSync, constants, fstatSync, openSync, readSync, statSync, writeSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  ARTIFACT_CHUNK_BYTES,
  type ArtifactPutRequest,
  type EndpointReply,
  type WireError,
} from "../src/bunshin/wire.ts";
import type { ArtifactStore } from "./artifacts.ts";

const refuse = (code: WireError["code"], message: string): EndpointReply => ({
  ok: false,
  error: { code, message },
});

const digestOf = (path: string): string => {
  const hash = createHash("sha256");
  const buffer = Buffer.alloc(ARTIFACT_CHUNK_BYTES);
  const fd = openSync(path, "r");
  try {
    for (let read = readSync(fd, buffer); read > 0; read = readSync(fd, buffer)) {
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest("hex");
};

/** Writes a chunk where it belongs, keeping what is there, and answers the bytes now held. */
const placed = (path: string, bytes: Uint8Array, offset: number): number => {
  const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT, 0o600);
  try {
    // A disk that fills takes a part first and says so on the next write.
    for (let at = 0; at < bytes.length;)
      at += writeSync(fd, bytes, at, bytes.length - at, offset + at);
    return fstatSync(fd).size;
  } finally {
    closeSync(fd);
  }
};

/**
 * One chunk of an upload. Uploads of one digest carry the same bytes and share one file, so a chunk
 * may repeat what is held but never leave a gap; the final one checks the size and SHA-256 the
 * upload named, and only then is the artifact readable. A mismatch drops the upload. Every step is
 * synchronous, so two chunks never interleave.
 */
export const artifactPut = (store: ArtifactStore, request: ArtifactPutRequest): EndpointReply => {
  const { sha256, size, offset } = request;
  const stored = store.sizeOf(sha256);
  if (stored !== undefined) {
    if (stored !== size) {
      return refuse(
        "artifact_mismatch",
        `artifact size mismatch: expected ${size}, the store holds ${stored}`,
      );
    }
    store.touch(sha256);
    return { ok: true, kind: "artifact.put", received: size, stored: true };
  }
  const upload = store.uploadPath(sha256);
  const holds = statSync(upload, { throwIfNoEntry: false })?.size ?? 0;
  if (offset > holds) {
    return refuse(
      "artifact_offset",
      `artifact.put chunk at offset ${offset}, but the upload holds ${holds} bytes`,
    );
  }
  const bytes = Buffer.from(request.base64, "base64");
  let received: number;
  try {
    received = placed(upload, bytes, offset);
  } catch (error) {
    store.discard(upload);
    throw error;
  }
  const mismatch = (message: string): EndpointReply => {
    store.discard(upload);
    return refuse("artifact_mismatch", message);
  };
  if (received > size || (request.final && received !== size)) {
    return mismatch(`artifact size mismatch: expected ${size}, received ${received}`);
  }
  if (!request.final) return { ok: true, kind: "artifact.put", received, stored: false };
  const actual = digestOf(upload);
  if (actual !== sha256) {
    return mismatch(`artifact digest mismatch: expected ${sha256}, received ${actual}`);
  }
  store.adopt(upload, sha256);
  store.sweep();
  return { ok: true, kind: "artifact.put", received, stored: true };
};
