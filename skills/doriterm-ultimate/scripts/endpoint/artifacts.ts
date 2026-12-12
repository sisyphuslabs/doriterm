import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, statSync, utimesSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { ARTIFACT_CHUNK_BYTES, SETTLED_RETENTION_MS } from "../src/bunshin/wire.ts";
import { ownedPaths } from "./owned-paths.ts";

export const SHA256 = /^[0-9a-f]{64}$/;
const UPLOAD_PREFIX = ".put-";

export type ArtifactChunk = { readonly bytes: Uint8Array; readonly size: number };

export const artifactStore = (state: string, now: () => number = Date.now) => {
  const owned = ownedPaths(state);
  const dir = join(owned.endpoint, "artifacts");
  const pathOf = (sha256: string): string => {
    if (!SHA256.test(sha256)) throw new Error(`not a sha256 digest: ${sha256}`);
    return join(dir, sha256);
  };
  // A stored artifact's age is the last time something placed it: put again, it lives on.
  const touch = (path: string): void => {
    const at = new Date(now());
    utimesSync(path, at, at);
  };
  const sizeOf = (sha256: string): number | undefined =>
    statSync(pathOf(sha256), { throwIfNoEntry: false })?.size;
  return {
    dir,
    put: async (bytes: Uint8Array): Promise<string> => {
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const target = pathOf(sha256);
      if (existsSync(target)) {
        touch(target);
        return sha256;
      }
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const temp = owned.own(join(dir, `.tmp-${randomUUID()}`));
      try {
        await writeFile(temp, bytes, { mode: 0o600 });
        await owned.move(temp, target);
      } catch (error) {
        owned.remove(temp);
        throw error;
      }
      touch(target);
      return sha256;
    },
    /** At most ARTIFACT_CHUNK_BYTES from `offset`; undefined for a digest nothing holds. */
    read: async (
      sha256: string,
      offset: number,
      length: number,
    ): Promise<ArtifactChunk | undefined> => {
      const file = Bun.file(pathOf(sha256));
      if (!(await file.exists())) return undefined;
      const size = file.size;
      const start = Math.min(offset, size);
      const end = Math.min(start + Math.min(length, ARTIFACT_CHUNK_BYTES), size);
      return { bytes: await file.slice(start, end).bytes(), size };
    },
    bytes: async (sha256: string): Promise<Uint8Array | undefined> => {
      const file = Bun.file(pathOf(sha256));
      return (await file.exists()) ? file.bytes() : undefined;
    },
    sizeOf,
    touch: (sha256: string): void => touch(pathOf(sha256)),
    remove: (sha256: string): void => owned.remove(pathOf(sha256)),
    has: (sha256: string): boolean => existsSync(pathOf(sha256)),
    uploadPath: (sha256: string): string => {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      return owned.own(join(dir, `${UPLOAD_PREFIX}${basename(pathOf(sha256))}`));
    },
    adopt: (upload: string, sha256: string): void => {
      renameSync(owned.own(upload), pathOf(sha256));
      touch(pathOf(sha256));
    },
    discard: (upload: string): void => owned.remove(upload),
    /**
     * Removes what nothing placed for SETTLED_RETENTION_MS: uploads and packed trees a caller has
     * long read, and uploads left unfinished. A result artifact goes with its ledger row sooner.
     */
    sweep: (): void => {
      if (!existsSync(dir)) return;
      const cutoff = now() - SETTLED_RETENTION_MS;
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        const stat = statSync(path, { throwIfNoEntry: false });
        if (stat?.isFile() === true && stat.mtimeMs < cutoff) owned.remove(path);
      }
    },
  };
};

export type ArtifactStore = ReturnType<typeof artifactStore>;
