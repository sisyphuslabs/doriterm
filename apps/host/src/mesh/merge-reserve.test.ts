import { describe, expect, test } from "bun:test";
import { hashOf, MAX_OPEN_RECORDS, MAX_RECORDS, parseRecord, RESERVE_PER_LINEAGE, type Signed } from "@doriface/mesh";
import { appendOwn, mergeBatch } from "./merge.ts";
import { meshOf, type Peer, peer, Signer, storeOf } from "./testing/mesh-peers.ts";

const [a, b, c, d, e] = [peer("a"), peer("b"), peer("c"), peer("d"), peer("e")];

const headOf = (records: readonly Signed[]): string => {
  const last = records.at(-1);
  if (last === undefined) throw new Error("an empty log has no head");
  return hashOf(last);
};

/** A mesh of a, b and c whose log a's acks fill to `size` records, each signed for real; acks are the cheapest to view. */
const logOf = (() => {
  const { records, meshId } = meshOf([a, b, c]);
  const full: Signed[] = [...records];
  const signer = new Signer(a, full);
  while (full.length < MAX_OPEN_RECORDS) full.push(signer.ack([headOf(full)]));
  return (size: number) => ({ records: full.slice(0, size), meshId });
})();

const isMember = (members: readonly { readonly signPub: string }[], who: Peer): boolean =>
  members.some((member) => member.signPub === who.signPub);

describe("removals keep their slots when the open log is full", () => {
  test("this host's own removal is stored and applied at once; a rename is refused", () => {
    const { records, meshId } = logOf(MAX_OPEN_RECORDS);
    const deps = { store: storeOf(a, records), identity: a.machine.identity, meshId };
    expect(() => appendOwn(deps, { type: "name", signPub: a.signPub, name: "a2" })).toThrow("mesh log full");
    const removal = appendOwn(deps, { type: "revoke", signPubs: [c.signPub], reason: "revoke" });
    expect(removal.added).toHaveLength(1);
    expect(isMember(removal.view.members, c)).toBe(false);
    expect(deps.store.read()?.records).toHaveLength(MAX_OPEN_RECORDS + 1);
  });

  test("a peer's removal merges into the reserved slots and signs no ack there", () => {
    const { records, meshId } = logOf(MAX_OPEN_RECORDS);
    const removal = new Signer(a, records).revoke([headOf(records)], c);
    const deps = { store: storeOf(b, records), identity: b.machine.identity, meshId };
    const result = mergeBatch(deps, [removal]);
    expect(result.refused).toEqual([]);
    expect(result.added).toEqual([removal]);
    expect(result.ack).toBeUndefined();
    expect(isMember(result.view.members, c)).toBe(false);
  });

  test("a membership record that takes the last open slot is merged without an ack", () => {
    const { records, meshId } = logOf(MAX_OPEN_RECORDS - 1);
    const removal = new Signer(a, records).revoke([headOf(records)], c);
    const deps = { store: storeOf(b, records), identity: b.machine.identity, meshId };
    const result = mergeBatch(deps, [removal]);
    expect(result.added).toEqual([removal]);
    expect(result.ack).toBeUndefined();
    expect(deps.store.read()?.records).toHaveLength(MAX_OPEN_RECORDS);
  });
  test("a removal with more concurrent heads than one body holds still fits the reserve", () => {
    const extraPeers = Array.from({ length: 45 }, (_, i) => peer(`w${i}`));
    const { records: open, meshId } = meshOf([a, b, c, ...extraPeers]);
    const records: Signed[] = [...open];
    const byA = new Signer(a, records);
    while (records.length < MAX_OPEN_RECORDS - extraPeers.length - 2) records.push(byA.ack([headOf(records)]));
    const branchBase = headOf(records);
    // Fan out > 45 concurrent heads so no single record body can list all of them, placing e's admission at the end.
    for (const p of extraPeers) records.push(new Signer(p, records).ack([branchBase]));
    const admitE = new Signer(b, records).admit(e, [branchBase]);
    records.push(admitE);
    records.push(byA.ack([branchBase]));
    expect(records.length).toBeGreaterThanOrEqual(MAX_OPEN_RECORDS);
    expect(records.length).toBeLessThan(MAX_RECORDS);

    const deps = { store: storeOf(a, records), identity: a.machine.identity, meshId };
    const removal = appendOwn(deps, { type: "revoke", signPubs: [e.signPub], reason: "revoke" });
    expect(removal.added).toHaveLength(1);
    expect(isMember(removal.view.members, e)).toBe(false);

    // Multi-key compromised revoke also fits wide heads in the reserve.
    const targets = extraPeers.slice(0, 8).map((p) => p.signPub);
    const multi = appendOwn(deps, { type: "revoke", signPubs: targets, reason: "compromised" });
    expect(multi.added).toHaveLength(1);
    for (const p of extraPeers.slice(0, 8)) expect(isMember(multi.view.members, p)).toBe(false);
  });

  test("lineage quota is enforced in appendOwn when a lineage exhausts its reserve slots", () => {
    const { records, meshId } = logOf(MAX_OPEN_RECORDS);
    const byB = new Signer(b, records);
    const filled: Signed[] = [...records];
    for (let i = 0; i < RESERVE_PER_LINEAGE; i++) filled.push(byB.revoke([headOf(filled)], c));

    const depsB = { store: storeOf(b, filled), identity: b.machine.identity, meshId };
    expect(() => appendOwn(depsB, { type: "revoke", signPubs: [c.signPub], reason: "revoke" })).toThrow(
      "mesh log full",
    );

    const depsA = { store: storeOf(a, filled), identity: a.machine.identity, meshId };
    const removal = appendOwn(depsA, { type: "revoke", signPubs: [c.signPub], reason: "revoke" });
    expect(removal.added).toHaveLength(1);
  });
});

describe("a removal of a member fits a log already holding MAX_RECORDS records", () => {
  test("this host signs it over its own latest record and the subject's admission, and applies it", () => {
    const reserveSigners = Array.from({ length: 8 }, (_, i) => peer(`r${i}`));
    const { records: open, meshId } = meshOf([a, b, c, d, ...reserveSigners]);
    const records: Signed[] = [...open];
    const byA = new Signer(a, records);
    while (records.length < MAX_OPEN_RECORDS - 1) records.push(byA.ack([headOf(records)]));
    const ownLatest = headOf(records);
    const byB = new Signer(b, records);
    const admitE = byB.admit(e, [ownLatest]);
    records.push(admitE);
    const signers = reserveSigners.map((p) => new Signer(p, records));
    for (let i = 0; records.length < MAX_RECORDS; i++) {
      const signer = signers[Math.floor(i / RESERVE_PER_LINEAGE)] ?? signers[0];
      if (signer === undefined) break;
      records.push(signer.revoke([headOf(records)], d));
    }
    const deps = { store: storeOf(a, records), identity: a.machine.identity, meshId };
    const removal = appendOwn(deps, { type: "revoke", signPubs: [e.signPub], reason: "revoke" });
    expect(removal.added).toHaveLength(1);
    expect(parseRecord(removal.added[0] as Signed)?.prev).toEqual([ownLatest, hashOf(admitE)]);
    expect(isMember(removal.view.members, e)).toBe(false);
    expect(deps.store.read()?.records).toHaveLength(MAX_RECORDS + 1);
  });
});
