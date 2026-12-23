import { createHash, randomBytes } from "node:crypto";
import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type InstallIdStore, isInstallId } from "../types.ts";
import { ensurePrivateDir, writeAtomicPrivate } from "./private-file.ts";

export const TELEMETRY_SUBDIR = "telemetry";
export const INSTALL_ID_FILENAME = "install-id";

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/**
 * Stores a random 32-byte lowercase hex `install_id` at `<stateDir>/telemetry/install-id` with POSIX mode `0600`
 * inside a `0700` directory. Derived from nothing on the machine; never created on `read()`.
 */
export class FileInstallIdStore implements InstallIdStore {
  readonly filePath: string;
  #fallbackId: string | undefined;

  constructor(stateDir: string) {
    this.filePath = join(stateDir, TELEMETRY_SUBDIR, INSTALL_ID_FILENAME);
  }

  read(): string | undefined {
    try {
      const value = readFileSync(this.filePath, "utf8").trim();
      return isInstallId(value) ? value : undefined;
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        return this.#fallbackId;
      }
      return this.#fallbackId;
    }
  }

  readOrCreate(): string {
    const existing = this.read();
    if (existing !== undefined) return existing;

    const fresh = randomBytes(32).toString("hex");
    try {
      ensurePrivateDir(dirname(this.filePath));
      writeFileSync(this.filePath, `${fresh}\n`, { flag: "wx", mode: 0o600 });
      if (process.platform !== "win32") chmodSync(this.filePath, 0o600);
      this.#fallbackId = undefined;
      return fresh;
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      const concurrent = this.read();
      if (concurrent !== undefined) return concurrent;
      try {
        writeAtomicPrivate(this.filePath, `${fresh}\n`);
        this.#fallbackId = undefined;
        return fresh;
      } catch (retryError) {
        if (!(retryError instanceof Error)) throw retryError;
        this.#fallbackId ??= fresh;
        return this.#fallbackId;
      }
    }
  }

  remove(): void {
    this.#fallbackId = undefined;
    rmSync(this.filePath, { force: true });
  }

  rotate(): string {
    const fresh = randomBytes(32).toString("hex");
    try {
      writeAtomicPrivate(this.filePath, `${fresh}\n`);
      this.#fallbackId = undefined;
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      this.#fallbackId = fresh;
    }
    return fresh;
  }
}
