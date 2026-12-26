import { isMeshName, type MeshNotice } from "@doriface/protocol";
import { join } from "node:path";
import { ensureStateDir, isRecord, readJson, writePrivateJson } from "./files.ts";

const FILE = "mesh-joins.json";
export const NOTICE_MS = 7 * 24 * 60 * 60 * 1000;

/** What the join is recorded as, at the join: the admission's record hash and its member and admitter. */
export interface JoinEntry {
  readonly id: string;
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
  readonly #log: (line: string) => void;
  #reported: "io" | "parse" | undefined;

  constructor(stateDir: string, log: (line: string) => void = () => undefined) {
    this.#path = join(ensureStateDir(stateDir), FILE);
    this.#log = log;
  }

  /** Adds an entry with the admission's record hash as its id; the caller holds the state lock. */
  add(entry: JoinEntry, durable: boolean): void {
    this.addAll([entry], durable);
  }

  /**
   * Adds entries in one write; an id already in the record keeps its entry and its days. Returns false when the file
   * could not be read because of an I/O error, in which case it is left untouched.
   */
  addAll(entries: readonly JoinEntry[], durable: boolean): boolean {
    if (entries.length === 0) return true;
    const read = this.#read();
    if (read.ioError) return false;
    const now = new Date();
    const known = new Set(read.entries.map((entry) => entry.id));
    const kept = read.entries.filter((entry) => Date.parse(entry.until) > now.getTime());
    const seenAt = now.toISOString();
    const until = new Date(now.getTime() + NOTICE_MS).toISOString();
    const added: MeshNotice[] = [];
    for (const entry of entries) {
      if (known.has(entry.id)) continue;
      known.add(entry.id);
      added.push({
        id: entry.id,
        hostId: entry.hostId,
        name: entry.name,
        admittedBy: entry.admittedBy,
        fingerprint: entry.fingerprint,
        seenAt,
        until,
      });
    }
    if (added.length === 0 && kept.length === read.entries.length) return true;
    writePrivateJson(this.#path, { version: 1, joins: [...kept, ...added] }, durable);
    this.#reported = undefined;
    return true;
  }

  /** The entries whose days are not over at `now`; damaged entries are left out, a damaged file reads as empty. */
  standing(now: Date): readonly MeshNotice[] {
    return this.#read().entries.filter((entry) => Date.parse(entry.until) > now.getTime());
  }

  #report(state: "io" | "parse", line: string): void {
    if (this.#reported === state) return;
    this.#reported = state;
    this.#log(line);
  }

  #read(): { readonly entries: readonly MeshNotice[]; readonly ioError: boolean } {
    let value: unknown;
    try {
      value = readJson(this.#path);
    } catch (error) {
      if (error instanceof SyntaxError) {
        this.#report("parse", "mesh: cannot parse mesh-joins.json; ignoring it");
        return { entries: [], ioError: false };
      }
      this.#report("io", "mesh: cannot read mesh-joins.json; leaving it untouched");
      return { entries: [], ioError: true };
    }
    if (value === undefined) {
      this.#reported = undefined;
      return { entries: [], ioError: false };
    }
    if (!isRecord(value) || value["version"] !== 1 || !Array.isArray(value["joins"])) {
      this.#report("parse", "mesh: cannot parse mesh-joins.json; ignoring it");
      return { entries: [], ioError: false };
    }
    this.#reported = undefined;
    return {
      entries: value["joins"].flatMap((raw) => {
        const entry = noticeOf(raw);
        return entry === undefined ? [] : [entry];
      }),
      ioError: false,
    };
  }
}
