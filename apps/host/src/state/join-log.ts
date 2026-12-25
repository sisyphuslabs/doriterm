import { isMeshName, type MeshNotice } from "@doriface/protocol";
import { join } from "node:path";
import { ensureStateDir, isRecord, readJson, writePrivateJson } from "./files.ts";

const FILE = "mesh-joins.json";
export const NOTICE_MS = 7 * 24 * 60 * 60 * 1000;

/** What the join is recorded as, at the join: the member and who admitted it, by hostId. */
export interface JoinEntry {
  readonly hostId: string;
  readonly name: string;
  readonly admittedBy: string;
  readonly fingerprint: string;
}

const ID = /^[a-z2-7]{26}$/;
const FINGERPRINT = /^([0-9A-F]{4} ){9}[0-9A-F]{4}$/;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

function noticeOf(value: unknown): MeshNotice | undefined {
  if (!isRecord(value)) return undefined;
  const { id, hostId, name, admittedBy, fingerprint, seenAt, until } = value;
  if (typeof id !== "string" || id.length === 0 || id.length > 128) return undefined;
  if (typeof hostId !== "string" || !ID.test(hostId)) return undefined;
  if (typeof name !== "string" || !isMeshName(name)) return undefined;
  if (typeof admittedBy !== "string" || !ID.test(admittedBy)) return undefined;
  if (typeof fingerprint !== "string" || !FINGERPRINT.test(fingerprint)) return undefined;
  if (typeof seenAt !== "string" || !TIME.test(seenAt) || !Number.isFinite(Date.parse(seenAt))) return undefined;
  if (typeof until !== "string" || !TIME.test(until) || !Number.isFinite(Date.parse(until))) return undefined;
  return { id, hostId, name, admittedBy, fingerprint, seenAt, until };
}

/**
 * Who joined this host's mesh and when, as it was at the join: a member that leaves, is removed or renamed changes no
 * entry. Nothing edits or deletes an entry before its days are over.
 */
export class JoinLog {
  readonly #path: string;

  constructor(stateDir: string) {
    this.#path = join(ensureStateDir(stateDir), FILE);
  }

  /** Adds an entry with a new id (crypto.randomUUID()), seenAt = now, until = now + NOTICE_MS; the caller holds the state lock. */
  add(entry: JoinEntry, durable: boolean): void {
    this.addAll([entry], durable);
  }

  /** Adds several entries with one write, for a sync or a founding transaction that stores many joins at once. */
  addAll(entries: readonly JoinEntry[], durable: boolean): void {
    if (entries.length === 0) return;
    const now = new Date();
    const kept = this.#read().filter((standing) => Date.parse(standing.until) > now.getTime());
    const seenAt = now.toISOString();
    const until = new Date(now.getTime() + NOTICE_MS).toISOString();
    const added = entries.map((entry): MeshNotice => ({
      id: crypto.randomUUID(),
      hostId: entry.hostId,
      name: entry.name,
      admittedBy: entry.admittedBy,
      fingerprint: entry.fingerprint,
      seenAt,
      until,
    }));
    writePrivateJson(this.#path, { version: 1, joins: [...kept, ...added] }, durable);
  }

  /** The entries whose days are not over at `now`; damaged entries are left out, a damaged file reads as empty. */
  standing(now: Date): readonly MeshNotice[] {
    return this.#read().filter((entry) => Date.parse(entry.until) > now.getTime());
  }

  #read(): readonly MeshNotice[] {
    let value: unknown;
    try {
      value = readJson(this.#path);
    } catch {
      return [];
    }
    if (value === undefined || !isRecord(value) || value["version"] !== 1 || !Array.isArray(value["joins"])) return [];
    return value["joins"].flatMap((raw) => {
      const entry = noticeOf(raw);
      return entry === undefined ? [] : [entry];
    });
  }
}
