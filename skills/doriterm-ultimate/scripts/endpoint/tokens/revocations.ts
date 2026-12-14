import { Database } from "bun:sqlite";

// bunshin's nonce denylist (hub-core mesh/revocation-store.ts at ef8b2205): an entry lives as long
// as a token can, the first reason given is kept, and an unrevoked nonce stays usable until expiry.
export const CAPABILITY_REVOCATION_TTL_MS = 86_400_000;

export type Revocations = {
  readonly add: (accountId: string, nonce: string, nowMs: number, reason?: string) => void;
  readonly isRevoked: (accountId: string, nonce: string, nowMs: number) => boolean;
};

/** The denylist on its own connection to the worker's store file, which runs in WAL mode. */
export const revocationsAt = (path: string): Revocations & { readonly close: () => void } => {
  const db = new Database(path, { create: true, strict: true });
  db.run("PRAGMA busy_timeout = 5000");
  return { ...revocationStore(db), close: () => db.close() };
};

export const revocationStore = (db: Database): Revocations => {
  db.run(
    `CREATE TABLE IF NOT EXISTS token_revocations (account_id TEXT NOT NULL, nonce TEXT NOT NULL,
       revoked_at INTEGER NOT NULL, reason TEXT, PRIMARY KEY (account_id, nonce))`,
  );
  const expired = db.query(
    "DELETE FROM token_revocations WHERE account_id = ? AND nonce = ? AND revoked_at <= ?",
  );
  const insert = db.query(
    "INSERT OR IGNORE INTO token_revocations (account_id, nonce, revoked_at, reason) VALUES (?, ?, ?, ?)",
  );
  const live = db.query(
    "SELECT 1 AS held FROM token_revocations WHERE account_id = ? AND nonce = ? AND revoked_at > ?",
  );
  return {
    add: (accountId, nonce, nowMs, reason) => {
      db.transaction(() => {
        expired.run(accountId, nonce, nowMs - CAPABILITY_REVOCATION_TTL_MS);
        insert.run(accountId, nonce, nowMs, reason ?? null);
      }).immediate();
    },
    isRevoked: (accountId, nonce, nowMs) =>
      live.get(accountId, nonce, nowMs - CAPABILITY_REVOCATION_TTL_MS) !== null,
  };
};
