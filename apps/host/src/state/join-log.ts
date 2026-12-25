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
const recently = (time: string | undefined, now: Date): boolean =>
  time !== undefined && Date.parse(time) + NOTICE_MS > now.getTime();

interface JoinRecordRead {
  readonly entries: readonly MeshNotice[];
  readonly problem: MeshNoticesProblem | undefined;
  readonly lostAt: string | undefined;
}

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
  readonly #meshLostAt: () => string | undefined;
  #reported: "io" | "parse" | "write" | undefined;
  /** Notices learned while the record could not be written, with their first-receipt times. */
  #pending: MeshNotice[] = [];
  /** When a join could not be written to the record, until a later write stores it. */
  #lostAt: string | undefined;

  constructor(
    stateDir: string,
    log: (line: string) => void = () => undefined,
    isMember: (hostId: string) => boolean = () => false,
    meshLostAt: () => string | undefined = () => undefined,
  ) {
    this.#isMember = isMember;
    this.#path = join(ensureStateDir(stateDir), FILE);
    this.#log = log;
    this.#meshLostAt = meshLostAt;
  }

  /** The time a join could not be written to the record and still waits to be stored; undefined once it is written. */
  unwrittenLostAt(): string | undefined {
    return this.#lostAt;
  }

  /** Adds an entry with the admission's record hash as its id; the caller holds the state lock. */
  add(entry: JoinEntry, durable: boolean): void {
    this.addAll([entry], durable);
  }

  /**
   * Adds entries in one write; an id already in the record keeps its entry and its days. Returns false when the file
   * cannot be read or writing it fails; entries not yet on disk stay in memory with their first-receipt times.
   */
  addAll(entries: readonly JoinEntry[], durable: boolean): boolean {
    if (entries.length === 0) return true;
    const now = new Date();
    const read = this.#read();
    if (read.problem === "unreadable") {
      this.#remember(entries, now);
      this.#lostAt ??= now.toISOString();
      return false;
    }
    return this.#write(entries, read, durable, now);
  }

  /** The standing entries and why the record cannot be read now; neither a path nor its content is included. */
  snapshot(now: Date): { readonly notices: readonly MeshNotice[]; readonly problem: MeshNoticesProblem | undefined } {
    let read = this.#read();
    const meshLostAt = this.#meshLostAt();
    if (
      read.problem !== "unreadable" &&
      (this.#pending.length > 0 || this.#lostAt !== undefined || recently(meshLostAt, now))
    ) {
      if (this.#write([], read, true, now)) read = this.#read();
    }
    if (read.problem === "unreadable")
      return { notices: read.entries.filter((entry) => this.#stands(entry, now)), problem: "unreadable" };
    const damaged =
      read.problem === "damaged" ||
      recently(read.lostAt, now) ||
      recently(this.#lostAt, now) ||
      recently(meshLostAt, now);
    return { notices: this.#shown(read.entries, now), problem: damaged ? "damaged" : read.problem };
  }

  /** The entries that stand at `now`; damaged entries are left out, a damaged file reads as empty. */
  standing(now: Date): readonly MeshNotice[] {
    return this.snapshot(now).notices;
  }

  #stands(entry: MeshNotice, now: Date): boolean {
    return Date.parse(entry.until) > now.getTime() || (entry.unasked === true && this.#isMember(entry.hostId));
  }

  #notice(entry: JoinEntry, now: Date): MeshNotice {
    return {
      id: entry.id,
      hostId: entry.hostId,
      name: entry.name,
      admittedBy: entry.admittedBy,
      fingerprint: entry.fingerprint,
      seenAt: now.toISOString(),
      until: new Date(now.getTime() + NOTICE_MS).toISOString(),
      ...(entry.unasked === true ? { unasked: true } : {}),
    };
  }

  #remember(entries: readonly JoinEntry[], now: Date, disk: readonly MeshNotice[] = []): void {
    const known = new Set([...disk, ...this.#pending].map((entry) => entry.id));
    for (const entry of entries) {
      if (known.has(entry.id)) continue;
      known.add(entry.id);
      this.#pending.push(this.#notice(entry, now));
    }
  }

  #shown(disk: readonly MeshNotice[], now: Date): MeshNotice[] {
    const seen = new Set<string>();
    const out: MeshNotice[] = [];
    for (const entry of [...disk, ...this.#pending]) {
      if (seen.has(entry.id) || !this.#stands(entry, now)) continue;
      seen.add(entry.id);
      out.push(entry);
    }
    return out;
  }

  #write(entries: readonly JoinEntry[], read: JoinRecordRead, durable: boolean, now: Date): boolean {
    const kept = read.entries.filter((entry) => this.#stands(entry, now));
    const seen = new Set(kept.map((entry) => entry.id));
    const pending = this.#pending.filter((entry) => {
      if (seen.has(entry.id) || !this.#stands(entry, now)) return false;
      seen.add(entry.id);
      return true;
    });
    const added: MeshNotice[] = [];
    for (const entry of entries) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      added.push(this.#notice(entry, now));
    }
    const active = (time: string | undefined): string | undefined => (recently(time, now) ? time : undefined);
    const meshLostAt = active(this.#meshLostAt());
    const lostAt =
      read.problem === "damaged" ? now.toISOString() : (active(read.lostAt) ?? active(this.#lostAt) ?? meshLostAt);
    try {
      writePrivateJson(
        this.#path,
        { version: 1, joins: [...kept, ...pending, ...added], ...(lostAt === undefined ? {} : { lostAt }) },
        durable,
      );
    } catch {
      this.#remember(entries, now, read.entries);
      this.#lostAt ??= now.toISOString();
      this.#report("write", "mesh: cannot write mesh-joins.json; keeping joins to write later");
      return false;
    }
    this.#pending = [];
    this.#lostAt = undefined;
    this.#reported = undefined;
    return true;
  }

  #report(state: "io" | "parse" | "write", line: string): void {
    if (this.#reported === state) return;
    this.#reported = state;
    this.#log(line);
  }

  #read(): JoinRecordRead {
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
