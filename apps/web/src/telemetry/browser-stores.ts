import {
  DEFAULT_TELEMETRY_PREFERENCES,
  type InstallIdStore,
  isInstallId,
  isRecord,
  parseTelemetryPreferences,
  type PreferencesStore,
  type QueuedTelemetryRecord,
  type TelemetryPreferences,
  type TelemetryQueue,
} from "@doriface/telemetry";
import type { StorageLike } from "../storage/guarded.ts";

export const TELEMETRY_INSTALL_ID_KEY = "doriface.telemetry.install-id.v1";
/** The random id crash reports carry; never the one usage analytics hash. */
export const CRASH_ID_KEY = "doriface.telemetry.crash-id.v1";
export const TELEMETRY_QUEUE_KEY = "doriface.telemetry.queue.v1";
export const TELEMETRY_PREFERENCES_KEY = "doriface.telemetry.preferences.v1";

const MAX_QUEUED_RECORDS = 100;

function randomInstallId(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function readJson(storage: StorageLike, key: string): unknown {
  const raw = storage.getItem(key);
  if (raw === null || raw === "") return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function parseRecord(raw: unknown): QueuedTelemetryRecord | undefined {
  if (!isRecord(raw) || !isRecord(raw["attributes"])) return undefined;
  const { id, timeMs, eventName } = raw;
  if (typeof id !== "string" || typeof timeMs !== "number" || typeof eventName !== "string") return undefined;
  const attributes: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(raw["attributes"])) {
    if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") return undefined;
    attributes[key] = value;
  }
  return { id, timeMs, eventName, attributes };
}

/** The random install_id in localStorage; created only by the SDK client after its consent gate passes. */
export class StorageInstallIdStore implements InstallIdStore {
  readonly #storage: StorageLike;
  readonly #key: string;

  constructor(storage: StorageLike, key: string = TELEMETRY_INSTALL_ID_KEY) {
    this.#storage = storage;
    this.#key = key;
  }

  read(): string | undefined {
    const stored = this.#storage.getItem(this.#key);
    return isInstallId(stored) ? stored : undefined;
  }

  readOrCreate(): string {
    return this.read() ?? this.rotate();
  }

  remove(): void {
    this.#storage.removeItem(this.#key);
  }

  rotate(): string {
    const fresh = randomInstallId();
    this.#storage.setItem(this.#key, fresh);
    return fresh;
  }
}

/** The bounded offline queue in localStorage; an empty queue leaves no key behind. */
export class StorageTelemetryQueue implements TelemetryQueue {
  readonly #storage: StorageLike;

  constructor(storage: StorageLike) {
    this.#storage = storage;
  }

  enqueue(record: QueuedTelemetryRecord): void {
    this.#write([...this.#read(), record].slice(-MAX_QUEUED_RECORDS));
  }

  peekBatch(limit: number): readonly QueuedTelemetryRecord[] {
    return this.#read().slice(0, Math.max(1, limit));
  }

  remove(ids: readonly string[]): void {
    const drop = new Set(ids);
    this.#write(this.#read().filter((record) => !drop.has(record.id)));
  }

  purge(): void {
    this.#storage.removeItem(TELEMETRY_QUEUE_KEY);
  }

  size(): number {
    return this.#read().length;
  }

  #read(): QueuedTelemetryRecord[] {
    const parsed = readJson(this.#storage, TELEMETRY_QUEUE_KEY);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(parseRecord).filter((record) => record !== undefined);
  }

  #write(records: readonly QueuedTelemetryRecord[]): void {
    if (records.length === 0) this.#storage.removeItem(TELEMETRY_QUEUE_KEY);
    else this.#storage.setItem(TELEMETRY_QUEUE_KEY, JSON.stringify(records));
  }
}

export class StoragePreferencesStore implements PreferencesStore {
  readonly #storage: StorageLike;

  constructor(storage: StorageLike) {
    this.#storage = storage;
  }

  read(): TelemetryPreferences {
    return (
      parseTelemetryPreferences(readJson(this.#storage, TELEMETRY_PREFERENCES_KEY)) ?? DEFAULT_TELEMETRY_PREFERENCES
    );
  }

  /** A local queue writer may wait across tabs. Only a new usage grant invalidates its old permission. */
  usageGrant(): string | undefined {
    const stored = readJson(this.#storage, TELEMETRY_PREFERENCES_KEY);
    const choice = parseTelemetryPreferences(stored);
    if (choice?.consent !== "accepted" || !choice.analyticsEnabled) return undefined;
    // Existing installations have only updatedAt. Keep that grant on the first crash-only edit.
    return isRecord(stored) && typeof stored["usageGrant"] === "string"
      ? stored["usageGrant"]
      : (choice.updatedAt ?? "");
  }

  write(preferences: TelemetryPreferences): void {
    const usageGrant =
      preferences.consent === "accepted" && preferences.analyticsEnabled
        ? (this.usageGrant() ?? crypto.randomUUID())
        : undefined;
    this.#storage.setItem(TELEMETRY_PREFERENCES_KEY, JSON.stringify({ ...preferences, usageGrant }));
  }
}

/** `omo.install.hash`: SHA-256 hex of the install_id text, the collector's wire contract. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
