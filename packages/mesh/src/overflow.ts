// The removal overflow (contract "Records"): past MAX_RECORDS, a record fits only if it removes members its own past
// admitted, and each signer has a share of these slots. The rule reads only the record and its past, so every host
// gives it the same verdict.

import { cardOf, hashOf, parseRecord, verifyCard } from "./records/codec.ts";
import { OVERFLOW_PER_SIGNER, RESERVE_PER_LINEAGE, type RecordBody, type Signed } from "./records/types.ts";

/** Whether `body` removes other members: the only record the slots from MAX_OPEN_RECORDS on take. */
export const isRemoval = (body: RecordBody): boolean =>
  body.type === "revoke" &&
  body.subject !== undefined &&
  "reason" in body.subject &&
  body.subject.reason !== "leave" &&
  body.subject.signPubs.some((key) => key !== body.by);

/** The key a found, admit or readmit lets sign: its card's subject, or the readmitted key. */
export function admittedBy(body: RecordBody): string | undefined {
  if (body.type === "readmit") return body.subject.signPub;
  if (body.type !== "found" && body.type !== "admit") return undefined;
  const raw = cardOf(body);
  return raw === undefined ? undefined : verifyCard(raw)?.signPub;
}

/** The keys of `keys` that no found, admit or readmit in the past of `prev` admits; the walk stops once none is left. */
function unadmitted(
  prev: readonly string[],
  byHash: ReadonlyMap<string, Signed>,
  keys: readonly string[],
): Set<string> {
  const missing = new Set(keys);
  const seen = new Set<string>();
  const stack = [...prev];
  while (missing.size > 0) {
    const hash = stack.pop();
    if (hash === undefined) break;
    if (seen.has(hash)) continue;
    seen.add(hash);
    const record = byHash.get(hash);
    const body = record === undefined ? undefined : parseRecord(record);
    if (body === undefined) continue;
    const admitted = admittedBy(body);
    if (admitted !== undefined) missing.delete(admitted);
    stack.push(...body.prev);
  }
  return missing;
}

const subjectsOf = (body: RecordBody): readonly string[] =>
  body.type === "revoke" && body.subject !== undefined && "signPubs" in body.subject ? body.subject.signPubs : [];

/** Whether `signer`'s top-level invitation lineage still has a slot in the reserve (MAX_OPEN_RECORDS..MAX_RECORDS - 1). */
export const admitsReserve = (
  signer: string,
  lineage: ReadonlyMap<string, string>,
  use: ReadonlyMap<string, number>,
): boolean => (use.get(lineage.get(signer) ?? signer) ?? 0) < RESERVE_PER_LINEAGE;

/** Whether `body` may take a slot past MAX_RECORDS, given how many such slots each signer already holds. */
export const admitsOverflow = (
  body: RecordBody,
  byHash: ReadonlyMap<string, Signed>,
  use: ReadonlyMap<string, number>,
): boolean =>
  isRemoval(body) &&
  (use.get(body.by) ?? 0) < OVERFLOW_PER_SIGNER &&
  unadmitted(body.prev, byHash, subjectsOf(body)).size === 0;

/**
 * The prev of a removal `self` signs in the reserve (MAX_OPEN_RECORDS..MAX_RECORDS - 1): all heads when they fit one
 * record body, otherwise a subset of heads covering `self`'s latest own record and each subject's admission, filled
 * with as many other heads as `fits` allows. Returns undefined when even the required heads do not fit.
 */
export function reservePrev(
  records: readonly Signed[],
  self: string,
  subjects: readonly string[],
  fits: (prev: readonly string[]) => boolean,
): string[] | undefined {
  const byHash = new Map<string, Signed>();
  const referenced = new Set<string>();
  const parsed = new Map<string, RecordBody>();
  let ownHash: string | undefined;
  let top = -1;
  const admissions = new Map<string, string>();
  for (const record of records) {
    const hash = hashOf(record);
    byHash.set(hash, record);
    const body = parseRecord(record);
    if (body === undefined) continue;
    parsed.set(hash, body);
    for (const prev of body.prev) referenced.add(prev);
    if (body.by === self && body.n > top) [ownHash, top] = [hash, body.n];
    const admitted = admittedBy(body);
    if (admitted !== undefined) admissions.set(admitted, hash);
  }
  const heads = [...byHash.keys()].filter((hash) => !referenced.has(hash));
  if (fits(heads)) return heads;

  const headSet = new Set(heads);
  const children = new Map<string, string[]>();
  for (const [hash, body] of parsed) {
    for (const prev of body.prev) {
      const list = children.get(prev);
      if (list === undefined) children.set(prev, [hash]);
      else list.push(hash);
    }
  }

  const chosen: string[] = [];
  const chosenSet = new Set<string>();
  const covered = new Set<string>();

  const markPast = (start: string): void => {
    const stack = [start];
    for (let hash = stack.pop(); hash !== undefined; hash = stack.pop()) {
      if (covered.has(hash)) continue;
      covered.add(hash);
      for (const prev of parsed.get(hash)?.prev ?? []) stack.push(prev);
    }
  };

  const headFor = (target: string): string | undefined => {
    const seen = new Set<string>();
    const queue = [target];
    for (let i = 0; i < queue.length; i++) {
      const hash = queue[i];
      if (hash === undefined || seen.has(hash)) continue;
      seen.add(hash);
      if (headSet.has(hash)) return hash;
      for (const child of children.get(hash) ?? []) queue.push(child);
    }
    return undefined;
  };

  const include = (target: string | undefined): void => {
    if (target === undefined || covered.has(target)) return;
    const head = headFor(target);
    if (head === undefined || chosenSet.has(head)) return;
    chosen.push(head);
    chosenSet.add(head);
    markPast(head);
  };

  include(ownHash);
  for (const key of subjects) include(admissions.get(key));
  if (!fits(chosen)) return undefined;
  for (const head of heads) {
    if (chosenSet.has(head)) continue;
    if (!fits([...chosen, head])) break;
    chosen.push(head);
    chosenSet.add(head);
  }
  return chosen;
}

/**
 * The prev of a removal `self` signs past MAX_RECORDS: its own latest record, and an admission of each subject that
 * record's past lacks. It names no other record, so every host that stores the admissions stores the removal.
 */
export function overflowPrev(records: readonly Signed[], self: string, subjects: readonly string[]): string[] {
  const byHash = new Map(records.map((record) => [hashOf(record), record]));
  let own: Signed | undefined;
  let top = -1;
  const admissions = new Map<string, Signed>();
  for (const record of records) {
    const body = parseRecord(record);
    if (body === undefined) continue;
    if (body.by === self && body.n > top) [own, top] = [record, body.n];
    const admitted = admittedBy(body);
    if (admitted !== undefined) admissions.set(admitted, record);
  }
  const prev = own === undefined ? [] : [hashOf(own)];
  for (const key of unadmitted(prev, byHash, subjects)) {
    const admission = admissions.get(key);
    if (admission !== undefined) prev.push(hashOf(admission));
  }
  return prev;
}
