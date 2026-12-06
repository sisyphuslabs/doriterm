import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isRecord, type QueuedTelemetryRecord, type TelemetryAttributes, type TelemetryQueue } from "../types.ts";
import { TELEMETRY_SUBDIR } from "./install-id-file.ts";

export interface DiskQueueOptions {
  readonly maxRecords?: number | undefined;
  readonly maxBytes?: number | undefined;
}

const DEFAULT_MAX_RECORDS = 500;
const DEFAULT_MAX_BYTES = 512 * 1024;

function ensurePrivateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") chmodSync(dir, 0o700);
}

function parseAttributes(raw: unknown): TelemetryAttributes | undefined {
  if (!isRecord(raw)) return undefined;
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") return undefined;
    out[k] = v;
  }
  return out;
}

function parseQueuedRecord(raw: unknown): QueuedTelemetryRecord | undefined {
  if (!isRecord(raw)) return undefined;
  const id = raw["id"];
  const timeMs = raw["timeMs"];
  const eventName = raw["eventName"];
  const attributes = parseAttributes(raw["attributes"]);
  if (
    typeof id !== "string" ||
    typeof timeMs !== "number" ||
    typeof eventName !== "string" ||
    attributes === undefined
  ) {
    return undefined;
  }
  return { id, timeMs, eventName, attributes };
}

/**
 * Bounded offline spool under `<stateDir>/telemetry/queue/`. Every file is written at mode `0600` atomically; oldest
 * files are evicted when limits are exceeded, and `purge()` immediately deletes every queued record on disk.
 */
export class DiskTelemetryQueue implements TelemetryQueue {
  readonly queueDir: string;
  readonly #maxRecords: number;
  readonly #maxBytes: number;
  #seq = 0;

  constructor(stateDir: string, options: DiskQueueOptions = {}) {
    this.queueDir = join(stateDir, TELEMETRY_SUBDIR, "queue");
    this.#maxRecords = Math.max(1, options.maxRecords ?? DEFAULT_MAX_RECORDS);
    this.#maxBytes = Math.max(1024, options.maxBytes ?? DEFAULT_MAX_BYTES);
  }

  enqueue(record: QueuedTelemetryRecord): void {
    ensurePrivateDir(this.queueDir);
    this.#seq += 1;
    const stamp = String(Math.max(0, Math.trunc(record.timeMs))).padStart(16, "0");
    const seq = String(this.#seq).padStart(6, "0");
    const safeId = record.id.replace(/[^a-zA-Z0-9_-]/gu, "").slice(0, 64) || randomBytes(8).toString("hex");
    const filename = `${stamp}-${seq}-${safeId}.json`;
    const target = join(this.queueDir, filename);
    const tmp = `${target}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(record)}\n`, { flag: "wx", mode: 0o600 });
    if (process.platform !== "win32") chmodSync(tmp, 0o600);
    try {
      renameSync(tmp, target);
    } catch (error) {
      rmSync(tmp, { force: true });
      throw error;
    }
    this.#enforceBounds();
  }

  peekBatch(limit: number): readonly QueuedTelemetryRecord[] {
    const files = this.#listFiles();
    const out: QueuedTelemetryRecord[] = [];
    for (const name of files) {
      if (out.length >= limit) break;
      const fullPath = join(this.queueDir, name);
      const record = this.#readFile(fullPath);
      if (record === undefined) {
        rmSync(fullPath, { force: true });
        continue;
      }
      out.push(record);
    }
    return out;
  }

  remove(ids: readonly string[]): void {
    if (ids.length === 0) return;
    const drop = new Set(ids);
    for (const name of this.#listFiles()) {
      const fullPath = join(this.queueDir, name);
      const record = this.#readFile(fullPath);
      if (record === undefined || drop.has(record.id)) {
        rmSync(fullPath, { force: true });
      }
    }
  }

  purge(): void {
    for (const name of this.#listFiles(true)) {
      rmSync(join(this.queueDir, name), { force: true });
    }
  }

  size(): number {
    return this.#listFiles().length;
  }

  #listFiles(includeTmp = false): readonly string[] {
    let entries: string[];
    try {
      entries = readdirSync(this.queueDir);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
      throw error;
    }
    return entries.filter((name) => name.endsWith(".json") || (includeTmp && name.endsWith(".tmp"))).toSorted();
  }

  #readFile(path: string): QueuedTelemetryRecord | undefined {
    try {
      const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
      return parseQueuedRecord(parsed);
    } catch (error) {
      if (error instanceof Error) return undefined;
      return undefined;
    }
  }

  #enforceBounds(): void {
    const files = [...this.#listFiles()];
    let totalBytes = 0;
    const sizes = new Map<string, number>();
    for (const name of files) {
      const stat = statSync(join(this.queueDir, name), { throwIfNoEntry: false });
      const size = stat?.size ?? 0;
      sizes.set(name, size);
      totalBytes += size;
    }
    while (files.length > this.#maxRecords || (files.length > 1 && totalBytes > this.#maxBytes)) {
      const oldest = files.shift();
      if (oldest === undefined) break;
      totalBytes -= sizes.get(oldest) ?? 0;
      rmSync(join(this.queueDir, oldest), { force: true });
    }
  }
}
