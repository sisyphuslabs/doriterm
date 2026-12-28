import { base64urlDecode, base64urlEncode, fingerprintOf, hostIdOf, type HostIdentity } from "@doriface/crypto";
import {
  door,
  encodeBody,
  fitsBody,
  hashOf,
  MAX_OPEN_RECORDS,
  MAX_PREV,
  MAX_RECORDS,
  memberCardOf,
  mergeAtDoor,
  overflowPrev,
  parseRecord,
  type RecordBody,
  reservePrev,
  type Signed,
  signRecord,
  type View,
  ViewCache,
  viewOf,
} from "@doriface/mesh";
import { AckCover } from "./ack-cover.ts";
import type { JoinEntry } from "./join-log.ts";
import type { MeshFile } from "./mesh-file.ts";

/** This host's own records are ahead of the counter it persisted: a restore from an older backup (section 10.1). */
export class CounterBehindError extends Error {
  override readonly name = "CounterBehindError";
}

export interface MergeResult {
  readonly added: readonly Signed[];
  readonly refused: readonly { readonly record: Signed; readonly reason: string }[];
  /** Held records the dangling pool's cap evicted, oldest first. */
  readonly dropped: readonly Signed[];
}

/** One read-modify-write of mesh.json, inside one state-lock hold (sections 5.5 and 8.4). */
export interface MeshTx {
  /** The stored records, with what this transaction merged or signed appended. */
  readonly records: readonly Signed[];
  /** The held records (design 3.3 steps 4-5), at most `MAX_DANGLING`. */
  readonly dangling: readonly Signed[];
  /** Runs the dangling pool and then `incoming` through the door against the records so far. */
  merge(incoming: readonly Signed[]): MergeResult;
  /** The view of the records so far, evaluated once per change. */
  view(): View;
  /** Signs this host's next record on the current heads; the counter is persisted before the signature exists. */
  sign(identity: HostIdentity, build: (n: number, prev: readonly string[]) => RecordBody): Signed;
  /** Marks an admission of this transaction as one nobody was asked about, for this host's own record of joins. */
  unasked(admission: Signed): void;
}

export interface TxDeps {
  readonly evaluate: (records: readonly Signed[]) => View;
  /** Persists `selfN` (and nothing else of this transaction) and returns the file as written. */
  readonly persistCounter: (file: MeshFile, selfN: number, view: View | undefined) => MeshFile;
  readonly log: (line: string) => void;
  /** This host's signing key, so a join of its own is never announced to it. */
  readonly self?: string | undefined;
  /** Records each member this transaction newly stores, before the member is written. */
  readonly joined: (entries: readonly JoinEntry[]) => void;
}

export const ownN = (records: readonly Signed[], self: string): number =>
  Math.max(0, ...records.flatMap((record) => (parseRecord(record)?.by === self ? [parseRecord(record)?.n ?? 0] : [])));

export const headsOf = (records: readonly Signed[]): string[] => {
  const referenced = new Set(records.flatMap((record) => parseRecord(record)?.prev ?? []));
  return records.map(hashOf).filter((hash) => !referenced.has(hash));
};

export class Transaction implements MeshTx {
  #disk: MeshFile;
  #records: readonly Signed[];
  #dangling: readonly Signed[];
  #view: { readonly records: readonly Signed[]; readonly view: View } | undefined;
  #changed = false;
  readonly #unasked = new Set<string>();
  /** Records this transaction added that the file does not hold yet: the index on disk does not cover them. */
  #unwritten = false;
  /** This host's record signed since the last write, when it is all that the index on disk does not cover. */
  #ownSince: Signed | undefined;
  /** Over the records as merged, for every own record signed on them since (see AckCover). */
  #cover: AckCover | undefined;
  /** Records added since the last joined step. */
  #pendingAdded: Signed[] = [];
  #self: string | undefined;
  readonly #deps: TxDeps;

  constructor(file: MeshFile, deps: TxDeps) {
    this.#disk = file;
    this.#records = file.records;
    this.#dangling = file.dangling;
    this.#deps = deps;
    this.#self = deps.self;
  }

  get records(): readonly Signed[] {
    return this.#records;
  }

  get dangling(): readonly Signed[] {
    return this.#dangling;
  }

  merge(incoming: readonly Signed[]): MergeResult {
    const known = new Set(this.#records.map(hashOf));
    const merged = mergeAtDoor(
      this.#records,
      this.#dangling,
      incoming.filter((record) => !known.has(hashOf(record))),
    );
    for (const { record, reason } of merged.refused)
      this.#deps.log(`mesh: refused record ${hashOf(record)}: ${reason}`);
    for (const record of merged.dropped)
      this.#deps.log(`mesh: dropped held record ${hashOf(record)}: the pool is full`);
    const poolChanged =
      merged.dangling.length !== this.#dangling.length ||
      merged.dangling.some((record, i) => record !== this.#dangling[i]);
    if (merged.added.length > 0 || poolChanged) this.#changed = true;
    if (merged.added.length > 0) {
      this.#records = merged.stored;
      this.#unwritten = true;
      this.#ownSince = undefined;
      this.#cover = undefined;
      this.#pendingAdded.push(...merged.added);
    }
    this.#dangling = merged.dangling;
    return { added: merged.added, refused: merged.refused, dropped: merged.dropped };
  }

  view(): View {
    if (this.#view?.records !== this.#records)
      this.#view = { records: this.#records, view: this.#deps.evaluate(this.#records) };
    return this.#view.view;
  }

  sign(identity: HostIdentity, build: (n: number, prev: readonly string[]) => RecordBody): Signed {
    const self = base64urlEncode(identity.sign.publicKey);
    this.#self = self;
    const own = ownN(this.#records, self);
    if (this.#disk.selfN < own) {
      throw new CounterBehindError(
        `counter behind its records (file ${this.#disk.selfN}, mesh ${own}): syncing before signing`,
      );
    }
    this.#recordJoined();
    // The counter is derived from the merged records, so it is written with them: a failure after this write
    // leaves a counter the stored records explain, and the next signature never reuses one a peer already holds.
    this.#disk = this.#deps.persistCounter(
      {
        ...this.#disk,
        records: this.#records,
        dangling: this.#dangling,
        index: this.#unwritten && !this.#inertSince() ? undefined : this.#disk.index,
      },
      own + 1,
      this.#view?.records === this.#records ? this.#view.view : undefined,
    );
    this.#unwritten = false;
    const record = signRecord(
      build(
        own + 1,
        this.#prevFor(self, () => build(own + 1, [])),
      ),
      identity.sign.secretKey,
    );
    const verdict = door(record, this.#records);
    if (!verdict.ok) throw new Error(`this host's own record was refused: ${verdict.reason}`);
    this.#records = [...this.#records, record];
    this.#changed = true;
    this.#unwritten = true;
    this.#ownSince = record;
    this.#pendingAdded.push(record);
    return record;
  }

  unasked(admission: Signed): void {
    this.#unasked.add(hashOf(admission));
  }

  /**
   * Which of `admissions` (hash to the key it admits, oldest first) let their subject in by what their signer knew: the
   * view of the records an admission was signed on and of itself. A removal the signer did not know of changes nothing,
   * whether this host learned of it before, with it or after it. The newest goes first, as its past settles most others.
   */
  #letIn(admissions: ReadonlyMap<string, string>): ReadonlySet<string> {
    const byHash = new Map(this.#records.map((record) => [hashOf(record), record]));
    const cache = new ViewCache();
    const letIn = new Set<string>();
    for (const hash of [...admissions.keys()].toReversed()) {
      if (letIn.has(hash)) continue;
      const past = new Set([hash]);
      for (const known of past) {
        const record = byHash.get(known);
        for (const prev of (record === undefined ? undefined : parseRecord(record))?.prev ?? []) past.add(prev);
      }
      const records = [...byHash].flatMap(([id, record]) => (past.has(id) ? [record] : []));
      const { governing } = viewOf(records, cache);
      for (const [admitted, signPub] of admissions) if (governing.get(signPub) === admitted) letIn.add(admitted);
    }
    return letIn;
  }

  /**
   * The admissions this transaction newly stores: each is a join this host is learning of for the first time, recorded
   * with the name, admitter and fingerprint it has at the join, including one the same transaction also revokes. An
   * admission that never let anybody in, such as one by a member removed before, is no join.
   * Existing records never come here, so an update or a first welcome announces nobody.
   */
  #recordJoined(): void {
    const pending = this.#pendingAdded;
    if (pending.length === 0) return;
    this.#pendingAdded = [];
    const admissions = pending.flatMap((record) => {
      const body = parseRecord(record);
      if (body?.type !== "admit" && body?.type !== "readmit") return [];
      const card = memberCardOf(body);
      return card === undefined ? [] : [{ hash: hashOf(record), body, card }];
    });
    if (admissions.length === 0) return;
    const view = this.view();
    const unclear = admissions.filter(({ hash, card }) => view.governing.get(card.signPub) !== hash);
    const letIn =
      unclear.length === 0 ? undefined : this.#letIn(new Map(unclear.map((each) => [each.hash, each.card.signPub])));
    const entries: JoinEntry[] = [];
    for (const { hash, body, card } of admissions) {
      if (card.signPub === this.#self) continue;
      if (view.governing.get(card.signPub) !== hash && letIn?.has(hash) !== true) continue;
      entries.push({
        id: hash,
        hostId: card.hostId,
        name: view.name.get(card.signPub) ?? card.name,
        admittedBy: hostIdOf(base64urlDecode(body.by)),
        fingerprint: fingerprintOf(base64urlDecode(card.noisePub)),
        ...(this.#unasked.has(hash) ? { unasked: true } : {}),
      });
    }
    if (entries.length > 0) this.#deps.joined(entries);
  }

  /**
   * Past MAX_RECORDS a removal names its own chain and its subjects' admissions (`overflowPrev`). In the reserve
   * (MAX_OPEN_RECORDS..MAX_RECORDS - 1), wide heads that exceed one body also fall back to a fitting subset (`reservePrev`).
   */
  #prevFor(self: string, draftOf: () => RecordBody): readonly string[] {
    if (this.#records.length < MAX_OPEN_RECORDS) return headsOf(this.#records);
    const draft = draftOf();
    const subjects =
      draft.type === "revoke" && draft.subject !== undefined && "signPubs" in draft.subject
        ? draft.subject.signPubs
        : [];
    if (this.#records.length >= MAX_RECORDS) return overflowPrev(this.#records, self, subjects);
    const fits = (prev: readonly string[]): boolean =>
      prev.length <= MAX_PREV && fitsBody(encodeBody({ ...draft, prev }));
    return reservePrev(this.#records, self, subjects, fits) ?? headsOf(this.#records);
  }

  /**
   * Whether the one record the index on disk does not cover is an own ack that leaves the index as it is, so the counter
   * is persisted with that index instead of a view evaluated again (#567).
   */
  #inertSince(): boolean {
    const own = this.#ownSince;
    if (own === undefined) return false;
    this.#cover ??= new AckCover(this.#records);
    return this.#cover.inert(own);
  }

  /** What to commit, with the view when it was evaluated on exactly these records; undefined when nothing changed. */
  commit(): { readonly file: MeshFile; readonly view: View | undefined } | undefined {
    if (!this.#changed) return undefined;
    this.#recordJoined();
    const file = { ...this.#disk, records: this.#records, dangling: this.#dangling };
    return { file, view: this.#view?.records === this.#records ? this.#view.view : undefined };
  }
}
