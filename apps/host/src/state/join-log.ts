import type { MeshNotice } from "@doriface/protocol";
import { join } from "node:path";
import type { JoinEntry } from "./mesh-tx.ts";
import { isRecord, readJson, writePrivateJson } from "./files.ts";

const FILE = "mesh-joins.json";

/** For how long every member shows an admission. */
export const NOTICE_MS = 7 * 24 * 60 * 60 * 1000;

const isNotice = (value: unknown): value is MeshNotice =>
  isRecord(value) &&
  ["id", "hostId", "name", "admittedBy", "fingerprint", "seenAt", "until"].every(
    (key) => typeof value[key] === "string",
  );

/**
 * Who joined this host's mesh and when, as it was at the join: a member that leaves, is removed or renamed changes no entry,
 * and neither does this host leaving its mesh. Nothing edits or deletes an entry before its days
 * are over; after them, one that nobody was asked about stands for as long as that machine is a member, and any other is
 * dropped. A device that dismisses a notice does so for itself, by its `id`, which no later join has.
 */
export class JoinLog {
  readonly #path: string;

  readonly #isMember: (hostId: string) => boolean;

  constructor(stateDir: string, isMember: (hostId: string) => boolean) {
    this.#isMember = isMember;
    this.#path = join(stateDir, FILE);
  }

  /** Adds an entry; the caller holds the state lock. */
  add(entry: JoinEntry, durable: boolean): void {
    const now = Date.now();
    const times = { seenAt: new Date(now).toISOString(), until: new Date(now + NOTICE_MS).toISOString() };
    const joins = [...this.standing(new Date(now)), { ...entry, id: crypto.randomUUID(), ...times }];
    writePrivateJson(this.#path, { version: 1, joins }, durable);
  }

  standing(now: Date): readonly MeshNotice[] {
    const file = readJson(this.#path);
    const joins: readonly unknown[] = isRecord(file) && Array.isArray(file["joins"]) ? file["joins"] : [];
    return joins
      .filter(isNotice)
      .filter(
        (entry) => now.getTime() < Date.parse(entry.until) || (entry.unasked === true && this.#isMember(entry.hostId)),
      );
  }
}
