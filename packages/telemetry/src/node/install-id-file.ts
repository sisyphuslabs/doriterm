import { createHash, randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type InstallIdStore, isInstallId } from "../types.ts";

export const TELEMETRY_SUBDIR = "telemetry";
export const INSTALL_ID_FILENAME = "install-id";
/** The random id crash reports carry; its own file, so it is never the one usage analytics hash. */
export const CRASH_ID_FILENAME = "crash-id";

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function ensurePrivateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") chmodSync(dir, 0o700);
}

function writeAtomicPrivate(path: string, text: string): void {
  ensurePrivateDir(dirname(path));
  const tmp = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(tmp, text, { flag: "wx", mode: 0o600 });
  if (process.platform !== "win32") chmodSync(tmp, 0o600);
  try {
    renameSync(tmp, path);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

/**
 * Stores a random 32-byte lowercase hex `install_id` at `<stateDir>/telemetry/install-id` with POSIX mode `0600`
 * inside a `0700` directory (or under `filename` there). Derived from nothing on the machine; never created on `read()`.
 */
export class FileInstallIdStore implements InstallIdStore {
  readonly filePath: string;
  #fallbackId: string | undefined;

  constructor(stateDir: string, filename: string = INSTALL_ID_FILENAME) {
    this.filePath = join(stateDir, TELEMETRY_SUBDIR, filename);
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
