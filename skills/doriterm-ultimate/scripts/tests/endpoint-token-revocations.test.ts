import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { CAPABILITY_REVOCATION_TTL_MS, revocationStore } from "../endpoint/tokens/revocations.ts";

const NOW = 1_700_000_000_000;

describe("the nonce denylist", () => {
  test("a revoked nonce is listed for its account only, for 24 h", () => {
    const db = new Database(":memory:");
    const store = revocationStore(db);
    store.add("acct-1", "n1", NOW, "leaked");
    expect(store.isRevoked("acct-1", "n1", NOW)).toBe(true);
    expect(store.isRevoked("acct-2", "n1", NOW)).toBe(false);
    expect(store.isRevoked("acct-1", "n2", NOW)).toBe(false);
    expect(store.isRevoked("acct-1", "n1", NOW + CAPABILITY_REVOCATION_TTL_MS - 1)).toBe(true);
    expect(store.isRevoked("acct-1", "n1", NOW + CAPABILITY_REVOCATION_TTL_MS)).toBe(false);
    db.close();
  });

  test("the first revocation is kept; one after it lapsed starts a new 24 h", () => {
    const db = new Database(":memory:");
    const store = revocationStore(db);
    store.add("acct-1", "n1", NOW, "first");
    store.add("acct-1", "n1", NOW + 10, "second");
    const kept: unknown = db.query("SELECT revoked_at, reason FROM token_revocations").get();
    expect(kept).toEqual({ revoked_at: NOW, reason: "first" });
    const later = NOW + CAPABILITY_REVOCATION_TTL_MS + 5;
    store.add("acct-1", "n1", later);
    expect(store.isRevoked("acct-1", "n1", later + CAPABILITY_REVOCATION_TTL_MS - 1)).toBe(true);
    db.close();
  });

  test("the table is created once and kept when the store is opened again", () => {
    const db = new Database(":memory:");
    revocationStore(db).add("acct-1", "n1", NOW);
    expect(revocationStore(db).isRevoked("acct-1", "n1", NOW)).toBe(true);
    db.close();
  });
});
