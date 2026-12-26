// The door (contract v1.5 "Records"; design section 3.3): the checks a record passes before it is stored. They need
// no view, only the record and the stored set.

import {
  cardOf,
  fitsBody,
  hashOf,
  isSignature,
  isSigned,
  meshIdOf,
  parseRecord,
  verifies,
  verifyCard,
} from "./records/codec.ts";
import { admitsOverflow, admitsReserve, isRemoval } from "./overflow.ts";
import { MAX_OPEN_RECORDS, MAX_RECORDS, MAX_STORED_RECORDS, type RecordBody, type Signed } from "./records/types.ts";
import { verifyReadmit } from "./records/readmit.ts";
import { validReadmitRecord } from "./view/engine.ts";

export type DoorReason =
  | "malformed"
  | "too large"
  | "bad signature"
  | "already stored"
  | "mesh log full"
  | "a second found"
  | "another mesh"
  | "unknown signer"
  | "dangling"
  | "bad card"
  | "bad readmission proof"
  | "invalid readmission"
  | "client record author"
  | "card inviter mismatch"
  | "rekey of another member"
  | "card nonce reused";

/** Reasons that hold a record in the dangling pool (design section 3.3 steps 4-5) instead of refusing it. */
export type HoldReason = Extract<DoorReason, "dangling" | "unknown signer">;
export type RefusalReason = Exclude<DoorReason, HoldReason>;

export type DoorResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly held: true; readonly reason: HoldReason }
  | { readonly ok: false; readonly held: false; readonly reason: RefusalReason };

const OK: DoorResult = { ok: true };
const refuse = (reason: RefusalReason): DoorResult => ({ ok: false, held: false, reason });
const hold = (reason: HoldReason): DoorResult => ({ ok: false, held: true, reason });

/** What the door needs from the stored set, built once per stored array and extended as the array grows. */
interface StoredIndex {
  readonly hashes: Set<string>;
  readonly byHash: Map<string, Signed>;
  /** Each signer's records stored past MAX_RECORDS. */
  readonly overflowUse: Map<string, number>;
  /** Each top-level invitation lineage's records stored in MAX_OPEN_RECORDS..MAX_RECORDS - 1. */
  readonly reserveUse: Map<string, number>;
  /** Each admitted signer's top-level invitation lineage (founder for founder, direct invitee of founder for subtrees). */
  readonly lineage: Map<string, string>;
  readonly signers: Set<string>;
  readonly machines: Set<string>;
  /** Each inviter's used card nonces: an admit (or a derived readmit card) uses its inviter's nonce once. */
  readonly inviterNonces: Map<string, Set<string>>;
  /** Every readmit's nonce, with the new signPub it admitted (contract M10: identical replacements agree). */
  readonly readmitNonces: Map<string, string>;
  founder: string | undefined;
  meshId: string | undefined;
  /** The array elements already indexed, to tell an append (index only the new tail) from a different set. */
  count: number;
  first: Signed | undefined;
  last: Signed | undefined;
}

const indexes = new WeakMap<readonly Signed[], StoredIndex>();

function useNonce(index: StoredIndex, inviter: string, nonce: string): void {
  const used = index.inviterNonces.get(inviter);
  if (used === undefined) index.inviterNonces.set(inviter, new Set([nonce]));
  else used.add(nonce);
}

function recordLineage(index: StoredIndex, key: string, lineage: string): void {
  if (!index.lineage.has(key)) index.lineage.set(key, lineage);
}

function add(index: StoredIndex, record: Signed, position: number): void {
  const hash = hashOf(record);
  index.hashes.add(hash);
  index.byHash.set(hash, record);
  const body = parseRecord(record);
  if (body === undefined) return;
  if (position >= MAX_OPEN_RECORDS && position < MAX_RECORDS) {
    const lineage = index.lineage.get(body.by) ?? body.by;
    index.reserveUse.set(lineage, (index.reserveUse.get(lineage) ?? 0) + 1);
  }
  if (position >= MAX_RECORDS) index.overflowUse.set(body.by, (index.overflowUse.get(body.by) ?? 0) + 1);
  if (body.type === "found") {
    index.meshId = meshIdOf(record);
    index.founder = body.by;
    recordLineage(index, body.by, body.by);
  }
  if (body.type === "readmit") {
    index.signers.add(body.subject.signPub);
    index.readmitNonces.set(body.subject.nonce, body.subject.signPub);
    useNonce(index, body.by, body.subject.nonce);
    const parent =
      index.lineage.get(body.subject.old) ??
      (body.by === index.founder ? body.subject.signPub : (index.lineage.get(body.by) ?? body.by));
    recordLineage(index, body.subject.signPub, parent);
    return;
  }
  const raw = cardOf(body);
  const card = raw === undefined ? undefined : verifyCard(raw);
  if (card === undefined) return;
  useNonce(index, card.inviter, card.nonce);
  if (body.type !== "rekey") {
    index.signers.add(card.signPub);
    if (card.kind !== "client") index.machines.add(card.signPub);
    if (body.type === "admit") {
      const parent = card.inviter === index.founder ? card.signPub : (index.lineage.get(card.inviter) ?? card.inviter);
      recordLineage(index, card.signPub, parent);
    }
  }
}

/**
 * The index of `stored`, kept per array. Callers treat a stored array as append-only: a call with the same array
 * indexes just the records appended since, and an array that shrank or whose first or last indexed element changed is
 * indexed from scratch. Replacing an interior element in place is not detected; never do it.
 */
function indexOf(stored: readonly Signed[]): StoredIndex {
  let index = indexes.get(stored);
  const reused =
    index !== undefined &&
    index.count <= stored.length &&
    (index.count === 0 || (stored[0] === index.first && stored[index.count - 1] === index.last));
  if (index === undefined || !reused) {
    index = {
      hashes: new Set(),
      byHash: new Map(),
      overflowUse: new Map(),
      reserveUse: new Map(),
      lineage: new Map(),
      signers: new Set(),
      machines: new Set(),
      inviterNonces: new Map(),
      readmitNonces: new Map(),
      founder: undefined,
      meshId: undefined,
      count: 0,
      first: undefined,
      last: undefined,
    };
    indexes.set(stored, index);
  }
  for (let i = index.count; i < stored.length; i++) {
    const record = stored[i];
    if (record !== undefined) add(index, record, i);
  }
  index.count = stored.length;
  index.first = stored[0];
  index.last = stored.at(-1);
  return index;
}

/**
 * Lets `copy`, a new array that starts with every element of `source`, reuse the index `source` already has; the
 * next call with `copy` indexes only what follows the indexed prefix.
 */
export function shareIndex(source: readonly Signed[], copy: readonly Signed[]): void {
  const index = indexes.get(source);
  if (index === undefined || indexes.has(copy)) return;
  indexes.set(copy, {
    ...index,
    hashes: new Set(index.hashes),
    byHash: new Map(index.byHash),
    overflowUse: new Map(index.overflowUse),
    reserveUse: new Map(index.reserveUse),
    lineage: new Map(index.lineage),
    signers: new Set(index.signers),
    machines: new Set(index.machines),
    inviterNonces: new Map([...index.inviterNonces].map(([inviter, used]) => [inviter, new Set(used)])),
    readmitNonces: new Map(index.readmitNonces),
  });
}

/** Whether `stored` holds a record with the body of `record`. */
export const holds = (stored: readonly Signed[], record: Signed): boolean => indexOf(stored).hashes.has(hashOf(record));

/** Whether `signer`'s invitation lineage still has a slot in the reserve (MAX_OPEN_RECORDS..MAX_RECORDS - 1). */
export function hasReserveSlot(stored: readonly Signed[], signer: string): boolean {
  const set = indexOf(stored);
  const size = set.hashes.size;
  if (size < MAX_OPEN_RECORDS) return true;
  if (size >= MAX_RECORDS) return false;
  return admitsReserve(signer, set.lineage, set.reserveUse);
}

/** The prev hashes of `record` that `stored` does not hold (a record with any is dangling and waits). */
export function missingFor(record: Signed, stored: readonly Signed[]): readonly string[] {
  const { hashes } = indexOf(stored);
  return (parseRecord(record)?.prev ?? []).filter((hash) => !hashes.has(hash));
}

function cardCheck(
  body: RecordBody,
  meshId: string,
  inviterNonces: ReadonlyMap<string, ReadonlySet<string>>,
): DoorResult {
  if (body.type !== "found" && body.type !== "admit" && body.type !== "rekey") return OK;
  const raw = cardOf(body);
  const card = raw === undefined ? undefined : verifyCard(raw);
  if (card === undefined || card.mesh !== meshId) return refuse("bad card");
  switch (body.type) {
    case "found":
      return card.signPub === body.by && card.inviter === "-" && card.kind !== "client" ? OK : refuse("bad card");
    case "admit":
      if (card.inviter !== body.by) return refuse("card inviter mismatch");
      return inviterNonces.get(card.inviter)?.has(card.nonce) === true ? refuse("card nonce reused") : OK;
    case "rekey":
      return card.signPub === body.by && card.inviter === body.by ? OK : refuse("rekey of another member");
  }
}

/** The size and the signature's shape are checked before the body is parsed, so an oversize record costs nothing. */
export function door(record: Signed, stored: readonly Signed[]): DoorResult {
  if (!isSigned(record)) return refuse("malformed");
  if (!fitsBody(record.body)) return refuse("too large");
  if (!isSignature(record.sig)) return refuse("bad signature");
  const body = parseRecord(record);
  if (body === undefined) return refuse("malformed");
  if (!verifies("record", record, body.by)) return refuse("bad signature");
  const set = indexOf(stored);
  if (set.hashes.has(hashOf(record))) return refuse("already stored");
  const size = set.hashes.size;
  if (size >= MAX_STORED_RECORDS) return refuse("mesh log full");
  if (size >= MAX_OPEN_RECORDS && !isRemoval(body)) return refuse("mesh log full");
  if (body.type === "found") {
    if (set.meshId !== undefined) return refuse("a second found");
    return body.mesh === "-" ? cardCheck(body, "-", set.inviterNonces) : refuse("another mesh");
  }
  if (set.meshId === undefined || body.mesh !== set.meshId) return refuse("another mesh");
  if (!set.signers.has(body.by)) return hold("unknown signer");
  if (!set.machines.has(body.by)) return refuse("client record author");
  if (body.prev.some((hash) => !set.hashes.has(hash))) return hold("dangling");
  if (size >= MAX_OPEN_RECORDS && size < MAX_RECORDS && !admitsReserve(body.by, set.lineage, set.reserveUse))
    return refuse("mesh log full");
  if (size >= MAX_RECORDS && !admitsOverflow(body, set.byHash, set.overflowUse)) return refuse("mesh log full");
  if (body.type === "readmit") {
    if (!verifyReadmit(body.mesh, body.subject)) return refuse("bad readmission proof");
    // An identical replacement from another holder carries the same nonce for the same new key (M10).
    const prior = set.readmitNonces.get(body.subject.nonce);
    if (prior !== undefined && prior !== body.subject.signPub) return refuse("card nonce reused");
    if (prior === undefined && set.inviterNonces.get(body.by)?.has(body.subject.nonce) === true)
      return refuse("card nonce reused");
    return validReadmitRecord(record, stored) ? OK : refuse("invalid readmission");
  }
  return cardCheck(body, body.mesh, set.inviterNonces);
}
