import { describe, expect, test } from "bun:test";
import { hashOf, MAX_OPEN_RECORDS, type Signed } from "@doriface/mesh";
import { cpuHeadroom } from "../testing/cpu-headroom.ts";
import { appendOwn, mergeBatch } from "./merge.ts";
import { meshOf, type Peer, peer, Signer, storeOf } from "./testing/mesh-peers.ts";

const BUDGET_MS = 30_000;
const [a, b, c] = [peer("a"), peer("b"), peer("c")];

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
  test(
    "this host's own removal is stored and applied at once; a rename is refused",
    cpuHeadroom(
      20,
      () => {
        const { records, meshId } = logOf(MAX_OPEN_RECORDS);
        const deps = { store: storeOf(a, records), identity: a.machine.identity, meshId };
        expect(() => appendOwn(deps, { type: "name", signPub: a.signPub, name: "a2" })).toThrow("mesh log full");
        const removal = appendOwn(deps, { type: "revoke", signPubs: [c.signPub], reason: "revoke" });
        expect(removal.added).toHaveLength(1);
        expect(isMember(removal.view.members, c)).toBe(false);
        expect(deps.store.read()?.records).toHaveLength(MAX_OPEN_RECORDS + 1);
      },
      BUDGET_MS,
    ),
    BUDGET_MS,
  );

  test(
    "a peer's removal merges into the reserved slots and signs no ack there",
    cpuHeadroom(
      20,
      () => {
        const { records, meshId } = logOf(MAX_OPEN_RECORDS);
        const removal = new Signer(a, records).revoke([headOf(records)], c);
        const deps = { store: storeOf(b, records), identity: b.machine.identity, meshId };
        const result = mergeBatch(deps, [removal]);
        expect(result.refused).toEqual([]);
        expect(result.added).toEqual([removal]);
        expect(result.ack).toBeUndefined();
        expect(isMember(result.view.members, c)).toBe(false);
      },
      BUDGET_MS,
    ),
    BUDGET_MS,
  );

  test(
    "a membership record that takes the last open slot is merged without an ack",
    cpuHeadroom(
      20,
      () => {
        const { records, meshId } = logOf(MAX_OPEN_RECORDS - 1);
        const removal = new Signer(a, records).revoke([headOf(records)], c);
        const deps = { store: storeOf(b, records), identity: b.machine.identity, meshId };
        const result = mergeBatch(deps, [removal]);
        expect(result.added).toEqual([removal]);
        expect(result.ack).toBeUndefined();
        expect(deps.store.read()?.records).toHaveLength(MAX_OPEN_RECORDS);
      },
      BUDGET_MS,
    ),
    BUDGET_MS,
  );
});
