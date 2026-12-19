import { describe, expect, test } from "bun:test";
import { hashOf, signCard, signRecord } from "../src/records/codec.ts";
import {
  MAX_OPEN_RECORDS,
  MAX_RECORDS,
  MAX_STORED_RECORDS,
  RESERVE_PER_LINEAGE,
  type RevokeReason,
  type Signed,
} from "../src/records/types.ts";
import { A, aB, B, C, cardBody, MESH, reason, record, stored } from "./fixtures/door-set.ts";
import { keyOf } from "./fixtures/signed.ts";

/** `stored` followed by fillers up to `size` records: the door indexes stored records by hash without parsing them again. */
const logOf = (size: number): readonly Signed[] => [
  ...stored,
  ...Array.from({ length: size - stored.length }, (_, i) => ({ body: `filler ${i}`, sig: "" })),
];

const prev = [hashOf(aB)];
const ack = record({ type: "ack", by: A.pub, n: 3, prev });
const rename = record({ type: "name", by: A.pub, n: 3, prev, subject: { signPub: A.pub, name: "a2" } });
const revoke = (why: RevokeReason, signPub = B.pub): Signed =>
  record({ type: "revoke", by: A.pub, n: 3, prev, subject: { signPubs: [signPub], reason: why } });

describe("the last 256 slots of the mesh log take only removals", () => {
  test("the open part ends 256 records before the cap", () => {
    expect(MAX_RECORDS - MAX_OPEN_RECORDS).toBe(256);
  });

  test("below the open cap every kind of record is let in, as before", () => {
    const log = logOf(MAX_OPEN_RECORDS - 1);
    for (const r of [ack, rename, revoke("leave", A.pub), revoke("revoke"), revoke("compromised")])
      expect(reason(r, log)).toBeUndefined();
  });

  test("from the open cap on, an ack, a rename or a leave is refused as a full log", () => {
    const log = logOf(MAX_OPEN_RECORDS);
    expect(reason(ack, log)).toBe("mesh log full");
    expect(reason(rename, log)).toBe("mesh log full");
    expect(reason(revoke("leave", A.pub), log)).toBe("mesh log full");
  });

  test("a revoke that names only its own signer is no removal, whatever its reason", () => {
    const log = logOf(MAX_OPEN_RECORDS);
    expect(reason(revoke("revoke", A.pub), log)).toBe("mesh log full");
    expect(reason(revoke("compromised", A.pub), log)).toBe("mesh log full");
  });

  test("a removal of another member still fits up to the last slot", () => {
    for (const size of [MAX_OPEN_RECORDS, MAX_RECORDS - 1]) {
      expect(reason(revoke("revoke"), logOf(size))).toBeUndefined();
      expect(reason(revoke("compromised"), logOf(size))).toBeUndefined();
    }
    const alsoSelf = record({
      type: "revoke",
      by: A.pub,
      n: 3,
      prev,
      subject: { signPubs: [A.pub, B.pub], reason: "compromised" },
    });
    expect(reason(alsoSelf, logOf(MAX_OPEN_RECORDS))).toBeUndefined();
  });

  test("a full log refuses a removal of a never-admitted key, and anything at MAX_STORED_RECORDS", () => {
    expect(reason(revoke("revoke", C.pub), logOf(MAX_RECORDS))).toBe("mesh log full");
    expect(reason(revoke("revoke"), logOf(MAX_STORED_RECORDS))).toBe("mesh log full");
  });

  test("the 256 reserved slots are shared by top-level invitation lineage", () => {
    const D = keyOf("D");
    const E = keyOf("E");
    const aD = signRecord(
      {
        v: 2,
        mesh: MESH,
        type: "admit",
        by: B.pub,
        n: 1,
        prev,
        subject: { card: signCard(cardBody(D, MESH, B.pub, 10), D.secret) },
      },
      B.secret,
    );
    const aE = signRecord(
      {
        v: 2,
        mesh: MESH,
        type: "admit",
        by: D.pub,
        n: 1,
        prev: [hashOf(aD)],
        subject: { card: signCard(cardBody(E, MESH, D.pub, 11), E.secret) },
      },
      D.secret,
    );
    const aC = signRecord(
      {
        v: 2,
        mesh: MESH,
        type: "admit",
        by: A.pub,
        n: 3,
        prev,
        subject: { card: signCard(cardBody(C, MESH, A.pub, 12), C.secret) },
      },
      A.secret,
    );
    const base = [...stored, aD, aE, aC];
    const log: Signed[] = [
      ...base,
      ...Array.from({ length: MAX_OPEN_RECORDS - base.length }, (_, i) => ({ body: `filler ${i}`, sig: "" })),
    ];
    // B, D and E are all in B's invitation subtree, so they share one RESERVE_PER_LINEAGE quota.
    const half = Math.floor(RESERVE_PER_LINEAGE / 2);
    for (let i = 0; i < half; i++) {
      const r = record(
        { type: "revoke", by: B.pub, n: 2 + i, prev, subject: { signPubs: [C.pub], reason: "revoke" } },
        B,
      );
      expect(reason(r, log)).toBeUndefined();
      log.push(r);
    }
    for (let i = half; i < RESERVE_PER_LINEAGE; i++) {
      const signer = i % 2 === 0 ? D : E;
      const r = record(
        {
          type: "revoke",
          by: signer.pub,
          n: 10 + i,
          prev: [hashOf(aE)],
          subject: { signPubs: [C.pub], reason: "revoke" },
        },
        signer,
      );
      expect(reason(r, log)).toBeUndefined();
      log.push(r);
    }
    // B's subtree is now out of reserve slots, so B, D and E are all refused.
    for (const [idx, signer] of [B, D, E].entries()) {
      const r = record(
        {
          type: "revoke",
          by: signer.pub,
          n: 100 + idx,
          prev: [hashOf(aE)],
          subject: { signPubs: [C.pub], reason: "revoke" },
        },
        signer,
      );
      expect(reason(r, log)).toBe("mesh log full");
    }
    // Another top-level lineage (C, admitted directly by founder A) still has its own reserve quota.
    const rC = record(
      { type: "revoke", by: C.pub, n: 1, prev: [hashOf(aC)], subject: { signPubs: [B.pub], reason: "revoke" } },
      C,
    );
    expect(reason(rC, log)).toBeUndefined();
  });
});
