import { base64urlEncode, type HostIdentity } from "@doriface/crypto";
import {
  encodeBody,
  hasReserveSlot,
  hashOf,
  isRemoval,
  MAX_BODY_BYTES,
  MAX_OPEN_RECORDS,
  MAX_PREV,
  MAX_RECORDS,
  MAX_STORED_RECORDS,
  missingFor,
  parseRecord,
  type RecordBody,
  reservePrev,
  type RevokeReason,
  type Signed,
  type Subject,
} from "@doriface/mesh";
import { CounterBehindError, type MeshStore, type MeshTx } from "../state/mesh.ts";
import { headsOf, ownN } from "../state/mesh-tx.ts";
import { ownHeadFirst } from "./fold.ts";
import { type MeshView, meshViewOf } from "./mesh-view.ts";

export interface MergeDeps {
  readonly store: Pick<MeshStore, "transact" | "read" | "catchUp">;
  readonly identity: HostIdentity;
  readonly meshId: string;
  /**
   * The highest `n` of this host's key that a peer's `hello` claims and whose records have not arrived yet (section
   * 10.1): below it this host signs no record of its own. A merge holds its automatic ack back below it too
   * (`ackHeld`), and the ack is signed once no claim stands.
   */
  readonly counterFloor?: CounterFloor;
}

/** A peer's standing claim on this host's counter (section 10.1): its `n`, and the peer's name for messages. */
export interface CounterFloor {
  readonly n: number;
  readonly peer: string;
}

/**
 * Refuses a record of this host's own while a claim stands above its counter (section 10.1), whichever path signs it:
 * `appendOwn` and the operator's `mesh rename`, `mesh revoke` and `mesh leave` alike.
 */
export function checkFloor(records: readonly Signed[], self: string, floor: CounterFloor | undefined): void {
  const own = ownN(records, self);
  if (floor !== undefined && own < floor.n) {
    throw new CounterBehindError(
      `${floor.peer} holds counter ${floor.n} of this host's key, here ${own}: syncing before signing; ` +
        "run it again once those records arrive (a claim that brings none of them lapses within 30 s)",
    );
  }
}

export interface Refusal {
  readonly hash: string;
  readonly reason: string;
}

export interface MergeResult {
  /** Records stored by this transaction, in the order stored, this host's own acks included. */
  readonly added: readonly Signed[];
  readonly refused: readonly Refusal[];
  /** Hashes the dangling pool still waits for. */
  readonly wanted: readonly string[];
  /** The ack this merge wrote (section 5.5), if any. */
  readonly ack: Signed | undefined;
  /**
   * This host's stored counter was behind its own records (a restored backup), so it signed nothing (section 10.1);
   * the counter is caught up from the merged records, and the next merge signs.
   */
  readonly counterBehind: boolean;
  /** An ack was owed, but this host's counter is still below `counterFloor`: nothing was signed (section 10.1). */
  readonly ackHeld: boolean;
  readonly view: MeshView;
}

/** A record of this host's own, other than an ack: a revoke (or `mesh leave`'s self-revoke), or a rename. */
export type RecordDraft =
  | { readonly type: "revoke"; readonly signPubs: readonly string[]; readonly reason: RevokeReason }
  | { readonly type: "name"; readonly signPub: string; readonly name: string };

const MEMBERSHIP = new Set(["admit", "revoke", "rekey"]);
const selfOf = (deps: MergeDeps): string => base64urlEncode(deps.identity.sign.publicKey);

function bodyOf(deps: MergeDeps, n: number, prev: readonly string[], draft?: RecordDraft): RecordBody {
  const base = { v: 2, mesh: deps.meshId, by: selfOf(deps), n, prev } as const;
  if (draft === undefined) return { ...base, type: "ack" };
  const subject: Subject =
    draft.type === "revoke"
      ? { signPubs: draft.signPubs, reason: draft.reason }
      : { signPub: draft.signPub, name: draft.name };
  return { ...base, type: draft.type, subject };
}

const encoder = new TextEncoder();
const fits = (body: RecordBody): boolean => encoder.encode(encodeBody(body)).byteLength <= MAX_BODY_BYTES;

/**
 * The most of `heads` one ack can name, from the front: at most MAX_PREV, and few enough that its body stays within
 * 2048 bytes. The caller puts the head covering this host's own latest record first.
 */
function foldable(deps: MergeDeps, n: number, heads: readonly string[]): readonly string[] {
  let count = Math.min(heads.length, MAX_PREV);
  while (count > 1 && !fits(bodyOf(deps, n, heads.slice(0, count)))) count -= 1;
  return heads.slice(0, count);
}

const removing = (deps: MergeDeps, draft?: RecordDraft): boolean => isRemoval(bodyOf(deps, 0, [], draft));

/** How many records the log may hold before `draft` is signed: a removal may take the slots an ack or rename may not. */
const capFor = (deps: MergeDeps, draft?: RecordDraft): number =>
  removing(deps, draft) ? MAX_STORED_RECORDS : MAX_OPEN_RECORDS;

/**
 * Signs acks over subsets of the heads until they all fit one record's `prev` (section 5.2): at most 64 hashes, and
 * a body within 2048 bytes, which holds fewer than 64. Acks fold heads only in the open part of the log; in the
 * reserve (MAX_OPEN_RECORDS..MAX_RECORDS - 1), a removal whose lineage still has a slot fits over a subset of heads.
 */
function fitHeads(deps: MergeDeps, tx: MeshTx, draft?: RecordDraft): boolean {
  const fitsOne = (heads: readonly string[]): boolean =>
    heads.length <= MAX_PREV && fits(bodyOf(deps, Number.MAX_SAFE_INTEGER, heads, draft));
  const fitsReserve = (): boolean => {
    if (!removing(deps, draft) || !hasReserveSlot(tx.records, selfOf(deps))) return false;
    const subjects = draft?.type === "revoke" ? draft.signPubs : [];
    return reservePrev(tx.records, selfOf(deps), subjects, fitsOne) !== undefined;
  };
  // Past MAX_RECORDS a removal names only its own chain and its subjects' admissions, so no head needs folding.
  if (tx.records.length >= MAX_RECORDS && removing(deps, draft)) return tx.records.length < MAX_STORED_RECORDS;
  if (tx.records.length >= MAX_OPEN_RECORDS) return tx.records.length < MAX_RECORDS && fitsReserve();
  while (!fitsOne(headsOf(tx.records))) {
    if (tx.records.length >= MAX_OPEN_RECORDS) return fitsReserve();
    tx.sign(deps.identity, (n, prev) =>
      bodyOf(deps, n, foldable(deps, n, ownHeadFirst(tx.records, prev, selfOf(deps)))),
    );
  }
  return tx.records.length >= MAX_OPEN_RECORDS ? fitsReserve() : tx.records.length < capFor(deps, draft);
}

/**
 * A membership record signed by someone else is acked once, by a member that is valid in the merged view; `owed` is an
 * ack an earlier merge held back.
 */
function needsAck(deps: MergeDeps, added: readonly Signed[], view: () => MeshView, owed: boolean): boolean {
  const self = selfOf(deps);
  const membership = added.some((record) => {
    const body = parseRecord(record);
    return body !== undefined && body.by !== self && MEMBERSHIP.has(body.type);
  });
  return (owed || membership) && view().members.some((member) => member.signPub === self);
}

/** The view of `tx`'s records, evaluated once and only if asked: a batch that adds nothing never evaluates one. */
function viewOnce(tx: MeshTx): () => MeshView {
  let view: { readonly records: readonly Signed[]; readonly view: MeshView } | undefined;
  return () => {
    if (view?.records !== tx.records) view = { records: tx.records, view: meshViewOf(tx.records, tx.view()) };
    return view.view;
  };
}

function wantedBy(tx: MeshTx): readonly string[] {
  const stored = new Set(tx.records.map(hashOf));
  const missing = tx.dangling.flatMap((record) => missingFor(record, tx.records));
  return [...new Set(missing)].filter((hash) => !stored.has(hash));
}

/**
 * Merges a batch in one state transaction (section 5.5): the door and the dangling pool, the view, and the automatic
 * ack signed on the heads after the merge, all written in one generation, so no interleaved merge separates the ack
 * from the batch and nothing is pushed before it is committed. With `ackOwed` it signs the ack an earlier merge held.
 */
export function mergeBatch(deps: MergeDeps, batch: readonly Signed[], ackOwed = false): MergeResult {
  const result = deps.store.transact((tx) => {
    const before = tx.records.length;
    const merged = tx.merge(batch);
    const view = viewOnce(tx);
    let behind = false;
    let ack: Signed | undefined;
    const due = needsAck(deps, merged.added, view, ackOwed);
    const floor = deps.counterFloor;
    const held = due && floor !== undefined && ownN(tx.records, selfOf(deps)) < floor.n;
    if (due && !held) {
      try {
        if (fitHeads(deps, tx)) ack = tx.sign(deps.identity, (n, prev) => bodyOf(deps, n, prev));
      } catch (error) {
        if (!(error instanceof CounterBehindError)) throw error;
        behind = true;
      }
    }
    const refused = merged.refused.map(({ record, reason }) => ({ hash: hashOf(record), reason }));
    const added = tx.records.slice(before);
    const wanted = wantedBy(tx);
    if (added.length > 0) view();
    return {
      added,
      refused,
      wanted,
      ack,
      counterBehind: behind,
      ackHeld: held,
      get view(): MeshView {
        return view();
      },
    };
  });
  // This host's own records that arrived (a restored backup's) move its counter now, not at the next ack attempt, so an
  // operator command signs above them as soon as no claim stands.
  const self = selfOf(deps);
  const ownArrived = result.added.some((record) => record !== result.ack && parseRecord(record)?.by === self);
  if (result.counterBehind || ownArrived) deps.store.catchUp(deps.identity);
  return result;
}

/** Signs one record of this host's own (a revoke, a leave, a rename) in a transaction, after fitting its heads. */
export function appendOwn(deps: MergeDeps, draft: RecordDraft): MergeResult {
  return deps.store.transact((tx) => {
    checkFloor(tx.records, selfOf(deps), deps.counterFloor);
    const before = tx.records.length;
    if (!fitHeads(deps, tx, draft)) throw new Error(`mesh log full (${Math.min(capFor(deps, draft), MAX_RECORDS)})`);
    tx.sign(deps.identity, (n, prev) => bodyOf(deps, n, prev, draft));
    const view = meshViewOf(tx.records, tx.view());
    const added = tx.records.slice(before);
    return { added, refused: [], wanted: [], ack: undefined, counterBehind: false, ackHeld: false, view };
  });
}

/**
 * Whether the stored records owe this host's automatic ack (section 5.5): it is a member that has signed a record, and a
 * membership record by another member is not an ancestor of its latest own record. Derived from the records, so an ack
 * a claim held back is still owed after a restart (#156). A member that has signed nothing owes its admission ack
 * instead (see `owesAdmission`).
 */
export function owesAck(deps: MergeDeps): boolean {
  return deps.store.transact((tx) => {
    const self = selfOf(deps);
    if (!viewOnce(tx)().members.some((member) => member.signPub === self)) return false;
    const byHash = new Map(tx.records.map((record) => [hashOf(record), record]));
    let latest: { readonly n: number; readonly hash: string } | undefined;
    for (const [hash, record] of byHash) {
      const body = parseRecord(record);
      if (body?.by === self && (latest === undefined || body.n > latest.n)) latest = { n: body.n, hash };
    }
    if (latest === undefined) return false;
    const covered = new Set<string>();
    const stack = [latest.hash];
    for (let hash = stack.pop(); hash !== undefined; hash = stack.pop()) {
      if (covered.has(hash)) continue;
      covered.add(hash);
      const record = byHash.get(hash);
      for (const prev of record === undefined ? [] : (parseRecord(record)?.prev ?? [])) stack.push(prev);
    }
    return [...byHash].some(([hash, record]) => {
      const body = parseRecord(record);
      return body !== undefined && body.by !== self && MEMBERSHIP.has(body.type) && !covered.has(hash);
    });
  });
}

/** Whether this host is a member that has signed no record yet, so it owes the ack of its own admission. */
export function owesAdmission(deps: MergeDeps): boolean {
  return deps.store.transact(
    (tx) =>
      ownN(tx.records, selfOf(deps)) === 0 && viewOnce(tx)().members.some((member) => member.signPub === selfOf(deps)),
  );
}

/**
 * The joiner's side of section 5.5: a member admitted by another stores its admit from the welcome, not from a merge,
 * so it acks its admission once, as its first own record. The caller signs it only after a member's hello and with no
 * claim standing (see Claims), and never below `counterFloor`. Undefined when there is nothing to ack.
 */
export function ackAdmission(deps: MergeDeps): MergeResult | undefined {
  return deps.store.transact((tx) => {
    const own = ownN(tx.records, selfOf(deps));
    if (own > 0 || (deps.counterFloor !== undefined && own < deps.counterFloor.n)) return undefined;
    const view = viewOnce(tx);
    if (!view().members.some((member) => member.signPub === selfOf(deps))) return undefined;
    const before = tx.records.length;
    if (!fitHeads(deps, tx)) return undefined;
    const ack = tx.sign(deps.identity, (n, prev) => bodyOf(deps, n, prev));
    view();
    return {
      added: tx.records.slice(before),
      refused: [],
      wanted: [],
      ack,
      counterBehind: false,
      ackHeld: false,
      get view(): MeshView {
        return view();
      },
    };
  });
}
