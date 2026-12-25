import { isMeshName, type MeshNotice, type MeshNoticesProblem } from "@doriface/protocol";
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
  /** The offer let it in without a question on this host: such an entry stands for as long as that machine is a member. */
  readonly unasked?: true | undefined;
}

const ID = /^[a-z2-7]{26}$/;
const FINGERPRINT = /^([0-9A-F]{4} ){9}[0-9A-F]{4}$/;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

function noticeOf(value: unknown): MeshNotice | undefined {
  if (!isRecord(value)) return undefined;
  const { id, hostId, name, admittedBy, fingerprint, seenAt, until, unasked } = value;
  if (typeof id !== "string" || id.length === 0 || id.length > 128) return undefined;
  if (typeof hostId !== "string" || !ID.test(hostId)) return undefined;
  if (typeof name !== "string" || !isMeshName(name)) return undefined;
  if (typeof admittedBy !== "string" || !ID.test(admittedBy)) return undefined;
  if (typeof fingerprint !== "string" || !FINGERPRINT.test(fingerprint)) return undefined;
  if (typeof seenAt !== "string" || !TIME.test(seenAt) || !Number.isFinite(Date.parse(seenAt))) return undefined;
  if (typeof until !== "string" || !TIME.test(until) || !Number.isFinite(Date.parse(until))) return undefined;
  return { id, hostId, name, admittedBy, fingerprint, seenAt, until, ...(unasked === true ? { unasked } : {}) };
}

/**
 * Who joined this host's mesh and when, as it was at the join: a member that leaves, is removed or renamed changes no
 * entry. Nothing edits or deletes an entry before its days are over; after them, one that nobody was asked about stands for
 * as long as its machine is a member. A device that dismisses a notice does so for itself, by the entry's `id`.
 */
export class JoinLog {
  readonly #path: string;
  readonly #log: (line: string) => void;
  readonly #isMember: (hostId: string) => boolean;
  #reported: "io" | "parse" | undefined;

  constructor(
    stateDir: string,
    log: (line: string) => void = () => undefined,
    isMember: (hostId: string) => boolean = () => false,
  ) {
    this.#isMember = isMember;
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
    if (read.problem === "unreadable") return false;
    const now = new Date();
    const known = new Set(read.entries.map((entry) => entry.id));
    const kept = read.entries.filter((entry) => this.#stands(entry, now));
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
        ...(entry.unasked === true ? { unasked: true } : {}),
      });
    }
    if (added.length === 0 && kept.length === read.entries.length && read.problem !== "damaged") return true;
    const lostAt =
      read.problem === "damaged"
        ? now.toISOString()
        : read.lostAt !== undefined && Date.parse(read.lostAt) + NOTICE_MS > now.getTime()
          ? read.lostAt
          : undefined;
    writePrivateJson(
      this.#path,
      { version: 1, joins: [...kept, ...added], ...(lostAt === undefined ? {} : { lostAt }) },
      durable,
    );
    this.#reported = undefined;
    return true;
  }

  /** The standing entries and why the record cannot be read now; neither a path nor its content is included. */
  snapshot(now: Date): { readonly notices: readonly MeshNotice[]; readonly problem: MeshNoticesProblem | undefined } {
    const read = this.#read();
    const lostAt = read.lostAt === undefined ? undefined : Date.parse(read.lostAt);
    const recentlyDamaged = lostAt !== undefined && lostAt + NOTICE_MS > now.getTime();
    return {
      notices: read.entries.filter((entry) => this.#stands(entry, now)),
      problem: read.problem === "damaged" || recentlyDamaged ? "damaged" : read.problem,
    };
  }

  /** The entries that stand at `now`; damaged entries are left out, a damaged file reads as empty. */
  standing(now: Date): readonly MeshNotice[] {
    return this.snapshot(now).notices;
  }

  #stands(entry: MeshNotice, now: Date): boolean {
    return Date.parse(entry.until) > now.getTime() || (entry.unasked === true && this.#isMember(entry.hostId));
  }

  #report(state: "io" | "parse", line: string): void {
    if (this.#reported === state) return;
    this.#reported = state;
    this.#log(line);
  }

  #read(): {
    readonly entries: readonly MeshNotice[];
    readonly problem: MeshNoticesProblem | undefined;
    readonly lostAt: string | undefined;
  } {
    let value: unknown;
    try {
      value = readJson(this.#path);
    } catch (error) {
      if (error instanceof SyntaxError) {
        this.#report("parse", "mesh: cannot parse mesh-joins.json; ignoring it");
        return { entries: [], problem: "damaged", lostAt: undefined };
      }
      this.#report("io", "mesh: cannot read mesh-joins.json; leaving it untouched");
      return { entries: [], problem: "unreadable", lostAt: undefined };
    }
    if (value === undefined) {
      this.#reported = undefined;
      return { entries: [], problem: undefined, lostAt: undefined };
    }
    if (!isRecord(value) || value["version"] !== 1 || !Array.isArray(value["joins"])) {
      this.#report("parse", "mesh: cannot parse mesh-joins.json; ignoring it");
      return { entries: [], problem: "damaged", lostAt: undefined };
    }
    let lostAt: string | undefined;
    let damaged = false;
    const rawLostAt = value["lostAt"];
    if (rawLostAt !== undefined) {
      if (typeof rawLostAt === "string" && TIME.test(rawLostAt) && Number.isFinite(Date.parse(rawLostAt))) {
        lostAt = rawLostAt;
      } else {
        damaged = true;
      }
    }
    const entries: MeshNotice[] = [];
    for (const raw of value["joins"]) {
      const entry = noticeOf(raw);
      if (entry === undefined) damaged = true;
      else entries.push(entry);
    }
    if (damaged) {
      this.#report("parse", "mesh: cannot parse all of mesh-joins.json; ignoring what cannot be read");
    } else {
      this.#reported = undefined;
    }
    return { entries, problem: damaged ? "damaged" : undefined, lostAt };
  }
}
