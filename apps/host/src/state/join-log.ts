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

/** What mesh.json keeps of a join this host told of, so that an entry missing from the record is noticed. */
export type ToldJoin = Pick<MeshNotice, "id" | "hostId" | "until" | "unasked">;

const isTime = (value: unknown): value is string =>
  typeof value === "string" && TIME.test(value) && Number.isFinite(Date.parse(value));

export const toldJoin = ({ id, hostId, until, unasked }: MeshNotice): ToldJoin =>
  unasked === true ? { id, hostId, until, unasked } : { id, hostId, until };

export function toldJoinOf(value: unknown): ToldJoin | undefined {
  if (!isRecord(value)) return undefined;
  const { id, hostId, until, unasked } = value;
  if (typeof id !== "string" || typeof hostId !== "string" || !isTime(until)) return undefined;
  return { id, hostId, until, ...(unasked === true ? { unasked } : {}) };
}

interface JoinRecordRead {
  readonly entries: readonly MeshNotice[];
  readonly problem: MeshNoticesProblem | undefined;
}

function noticeOf(value: unknown): MeshNotice | undefined {
  if (!isRecord(value)) return undefined;
  const { id, hostId, name, admittedBy, fingerprint, seenAt, until, unasked } = value;
  if (typeof id !== "string" || id.length === 0 || id.length > 128) return undefined;
  if (typeof hostId !== "string" || !ID.test(hostId)) return undefined;
  if (typeof name !== "string" || !isMeshName(name)) return undefined;
  if (typeof admittedBy !== "string" || !ID.test(admittedBy)) return undefined;
  if (typeof fingerprint !== "string" || !FINGERPRINT.test(fingerprint)) return undefined;
  if (!isTime(seenAt) || !isTime(until)) return undefined;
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
  #reported: "io" | "parse" | "write" | undefined;
  /** Notices learned while the record could not be written, with their first-receipt times. */
  #pending: MeshNotice[] = [];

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
   * Adds entries in one write and returns them as they stand; an id already there keeps its entry and its days. When the
   * file cannot be read or written, what is not on disk stays in memory with its first-receipt time. An entry whose days are
   * over goes only after mesh.json has let go of it (`told`), so an end is never taken for a loss.
   */
  addAll(entries: readonly JoinEntry[], durable: boolean, told: readonly ToldJoin[] = []): readonly MeshNotice[] {
    if (entries.length === 0) return [];
    const now = new Date();
    const read = this.#read();
    const known = new Map([...read.entries, ...this.#pending].map((entry) => [entry.id, entry]));
    const added = entries.map((entry) => {
      const notice = known.get(entry.id) ?? this.#notice(entry, now);
      known.set(entry.id, notice);
      return notice;
    });
    const kept = new Set([...told, ...added].map((entry) => entry.id));
    const standing = [...known.values()].filter((entry) => this.stands(entry, now) || kept.has(entry.id));
    if (read.problem === "unreadable" || !this.#write(standing, durable)) {
      const disk = new Set(read.entries);
      this.#pending = standing.filter((entry) => !disk.has(entry));
    }
    return added;
  }

  /**
   * The standing entries and why some may be missing; neither a path nor its content is included. `told` is what this host
   * recorded before: one of them that is not in the file makes it `damaged`, whatever became of the file and however long ago.
   * It only reads: what waits in memory is shown from there and written with the next join.
   */
  snapshot(
    now: Date,
    told: readonly ToldJoin[] = [],
  ): {
    readonly notices: readonly MeshNotice[];
    readonly problem: MeshNoticesProblem | undefined;
    readonly missing: readonly ToldJoin[];
  } {
    const { entries, problem } = this.#read();
    const onDisk = new Set(entries.map((entry) => entry.id));
    const missing = problem === "unreadable" ? [] : told.filter((entry) => !onDisk.has(entry.id));
    const waiting = this.#pending.filter((entry) => !onDisk.has(entry.id));
    return {
      notices: [...entries, ...waiting].filter((entry) => this.stands(entry, now)),
      problem: problem ?? (missing.length > 0 ? "damaged" : undefined),
      missing,
    };
  }

  /** Writes the file anew with the entries that can be read, after the owner has seen that others are missing. */
  mend(durable: boolean): void {
    const { entries, problem } = this.#read();
    if (problem === "unreadable") throw new Error("this computer cannot read its record of new members");
    if (problem === "damaged") writePrivateJson(this.#path, { version: 1, joins: entries }, durable);
  }

  /** The entries that stand at `now`; damaged entries are left out, a damaged file reads as empty. */
  standing(now: Date): readonly MeshNotice[] {
    return this.snapshot(now).notices;
  }

  /** Whether a join is still to be told at `now`. */
  stands(entry: ToldJoin, now: Date): boolean {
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

  #write(joins: readonly MeshNotice[], durable: boolean): boolean {
    try {
      writePrivateJson(this.#path, { version: 1, joins }, durable);
    } catch {
      this.#report("write", "mesh: cannot write mesh-joins.json; keeping joins to write later");
      return false;
    }
    this.#pending = [];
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
        return { entries: [], problem: "damaged" };
      }
      this.#report("io", "mesh: cannot read mesh-joins.json; leaving it untouched");
      return { entries: [], problem: "unreadable" };
    }
    if (value === undefined) {
      this.#reported = undefined;
      return { entries: [], problem: undefined };
    }
    if (!isRecord(value) || value["version"] !== 1 || !Array.isArray(value["joins"])) {
      this.#report("parse", "mesh: cannot parse mesh-joins.json; ignoring it");
      return { entries: [], problem: "damaged" };
    }
    let damaged = false;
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
    return { entries, problem: damaged ? "damaged" : undefined };
  }
}
