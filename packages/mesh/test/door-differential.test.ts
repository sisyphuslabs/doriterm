import { describe, expect, test } from "bun:test";
import { door } from "../src/door.ts";
import { hashOf, signCard, signRecord } from "../src/records/codec.ts";
import { MAX_OPEN_RECORDS, type RevokeReason, type Signed } from "../src/records/types.ts";
import { A, B, C, cardBody, MESH, record, stored } from "./fixtures/door-set.ts";
import { keyOf, type TestKey } from "./fixtures/signed.ts";
import { door as legacyDoor } from "./oracle/legacy/door.ts";
import { pick, rng, type Rng } from "./sim/world.ts";

const RUNS = 40;
const AB_NONCE = 2;
const STEPS = 24;
const joiners: readonly TestKey[] = Array.from({ length: 6 }, (_, i) => keyOf(`J${i}`));

const fillers = (count: number): readonly Signed[] =>
  Array.from({ length: count }, (_, i) => ({ body: `filler ${i}`, sig: "" }));

function shuffled<T>(r: Rng, items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r.next() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

function prevOf(r: Rng, log: readonly Signed[]): readonly string[] {
  if (r.next() < 0.1) return [hashOf({ body: `missing ${r.next()}`, sig: "" })];
  return [
    hashOf(
      pick(
        r,
        log.filter((entry) => entry.sig !== ""),
      ),
    ),
  ];
}

function anyRecordFromMemberStrangerOrForger(r: Rng, log: readonly Signed[], nonce: () => number): Signed {
  const prev = prevOf(r, log);
  const n = 3 + Math.floor(r.next() * 50);
  const by = pick(r, [A, B, A, B, C]);
  const revoke = (signPub: string, reason: RevokeReason): Signed =>
    record({ type: "revoke", by: by.pub, n, prev, subject: { signPubs: [signPub], reason } }, by);
  switch (Math.floor(r.next() * 7)) {
    case 0:
      return record({ type: "ack", by: by.pub, n, prev }, by);
    case 1:
      return record({ type: "name", by: by.pub, n, prev, subject: { signPub: by.pub, name: `n${n}` } }, by);
    case 2:
      return revoke(by.pub, "leave");
    case 3:
      return revoke(pick(r, [A, B, C]).pub, pick(r, ["revoke", "compromised"] as const));
    case 4: {
      const joiner = pick(r, joiners);
      const card = signCard(cardBody(joiner, MESH, by.pub, r.next() < 0.2 ? AB_NONCE : nonce()), joiner.secret);
      return signRecord({ v: 2, mesh: MESH, type: "admit", by: by.pub, n, prev, subject: { card } }, by.secret);
    }
    case 5: {
      const forged = record({ type: "ack", by: by.pub, n: n + 1, prev }, by);
      return { ...record({ type: "ack", by: by.pub, n, prev }, by), sig: forged.sig };
    }
    default:
      return signRecord({ v: 2, mesh: "x".repeat(26), type: "ack", by: by.pub, n, prev }, by.secret);
  }
}

const runs = Array.from({ length: RUNS }, (_, run) => {
  const r = rng(run + 1);
  const padding = run % 3 === 0 ? MAX_OPEN_RECORDS - stored.length - STEPS : Math.floor(r.next() * 3000);
  const log: readonly Signed[] = [...stored, ...fillers(padding)];
  let nonces = 10;
  const batch = Array.from({ length: STEPS }, () => anyRecordFromMemberStrangerOrForger(r, log, () => nonces++));
  return { log, order: shuffled(r, batch) };
});

const PER_TEST = 5;
const outcomes = new Set<string>();
let judged = 0;

describe("below the open cap the door decides exactly as before the reserve (#3487)", () => {
  const groups = Array.from({ length: RUNS / PER_TEST }, (_, i) => i * PER_TEST);
  test.each(groups)("seeded logs %i..+5: records judged in random order give identical verdicts and logs", (first) => {
    for (const run of runs.slice(first, first + PER_TEST)) {
      const log = [...run.log];
      for (const next of run.order) {
        const verdict = door(next, log);
        expect(verdict).toEqual(legacyDoor(next, log));
        judged++;
        outcomes.add(verdict.ok ? "ok" : verdict.reason);
        if (verdict.ok) log.push(next);
      }
      expect(log.length).toBeLessThan(MAX_OPEN_RECORDS);
    }
  });

  test("every log was judged and every kind of verdict came up", () => {
    expect(judged).toBe(RUNS * STEPS);
    for (const outcome of ["ok", "dangling", "unknown signer", "bad signature", "another mesh", "card nonce reused"])
      expect(outcomes).toContain(outcome);
  });
});
