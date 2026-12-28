import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { OpEffect } from "../src/bunshin/wire.ts";
import { count, rawOf, text, type Raw } from "../src/json.ts";

export const SCHEMA_VERSION = 1;

export type OpState = "running" | "done" | "failed" | "indeterminate";

export type OpRow = {
  /** The opId for a mutate op; the request id for a read op, which bunshin never ledgers by opId. */
  readonly rowId: string;
  readonly opId: string;
  readonly op: string;
  readonly effect: OpEffect;
  readonly state: OpState;
  /** The JSON answered for a `done` row: the result itself, or its envelope. */
  readonly body: string | undefined;
  /** Set when `body` is an envelope: the artifact that holds the result. */
  readonly artifact: string | undefined;
  readonly error: string | undefined;
  readonly startedAtMs: number;
  readonly settledAtMs: number | undefined;
};

export type Settlement =
  | { readonly state: "done"; readonly body: string; readonly artifact: string | undefined }
  | { readonly state: "failed"; readonly error: string };

const SCHEMA = [
  `CREATE TABLE ops (row_id TEXT PRIMARY KEY, op_id TEXT NOT NULL, op TEXT NOT NULL, effect TEXT NOT NULL,
     state TEXT NOT NULL, body TEXT, artifact TEXT, error TEXT,
     started_at INTEGER NOT NULL, settled_at INTEGER)`,
  "CREATE INDEX ops_settled ON ops(settled_at)",
  "CREATE INDEX ops_artifact ON ops(artifact)",
  "CREATE INDEX ops_op ON ops(op_id)",
  "CREATE TABLE requests (request_id TEXT PRIMARY KEY, row_id TEXT NOT NULL)",
  "CREATE INDEX requests_row ON requests(row_id)",
  `CREATE TABLE slots (task_id TEXT NOT NULL, op_seq INTEGER NOT NULL, op_id TEXT NOT NULL,
     PRIMARY KEY (task_id, op_seq))`,
  "CREATE INDEX slots_op ON slots(op_id)",
];

const STATES: readonly OpState[] = ["running", "done", "failed", "indeterminate"];

const stateOf = (value: string | undefined): OpState => {
  const hit = STATES.find((state) => state === value);
  if (hit === undefined) throw new Error(`store row has an unknown state: ${String(value)}`);
  return hit;
};

const rowOf = (raw: Raw): OpRow => ({
  rowId: text(raw, "row_id") ?? "",
  opId: text(raw, "op_id") ?? "",
  op: text(raw, "op") ?? "",
  effect: text(raw, "effect") === "read" ? "read" : "mutate",
  state: stateOf(text(raw, "state")),
  body: text(raw, "body"),
  artifact: text(raw, "artifact"),
  error: text(raw, "error"),
  startedAtMs: count(raw, "started_at") ?? 0,
  settledAtMs: count(raw, "settled_at"),
});

const migrate = (db: Database): void => {
  const version = count(rawOf(db.query("PRAGMA user_version").get()), "user_version") ?? 0;
  if (version === SCHEMA_VERSION) return;
  if (version !== 0) {
    throw new Error(`store schema ${version} is not one this endpoint reads (${SCHEMA_VERSION})`);
  }
  db.transaction(() => {
    for (const statement of SCHEMA) db.run(statement);
    db.run(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  }).immediate();
};

export const openStore = (path: string) => {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new Database(path, { create: true, strict: true });
  db.run("PRAGMA journal_mode = WAL");
  db.run("PRAGMA busy_timeout = 5000");
  migrate(db);

  const one = (sql: string, ...params: (string | number)[]): Raw | undefined => {
    const found: unknown = db.query(sql).get(...params);
    return found === null || found === undefined ? undefined : rawOf(found);
  };

  return {
    atomically: <T>(work: () => T): T => db.transaction(work).immediate(),
    op: (rowId: string): OpRow | undefined => {
      const raw = one("SELECT * FROM ops WHERE row_id = ?", rowId);
      return raw === undefined ? undefined : rowOf(raw);
    },
    insertRunning: (
      rowId: string,
      opId: string,
      op: string,
      effect: OpEffect,
      nowMs: number,
    ): void => {
      db.query(
        `INSERT INTO ops (row_id, op_id, op, effect, state, started_at)
           VALUES (?, ?, ?, ?, 'running', ?)`,
      ).run(rowId, opId, op, effect, nowMs);
    },
    settle: (rowId: string, settlement: Settlement, nowMs: number): boolean => {
      const changed =
        settlement.state === "done"
          ? db
              .query(
                `UPDATE ops SET state = 'done', body = ?, artifact = ?, settled_at = ?
                   WHERE row_id = ? AND state = 'running'`,
              )
              .run(settlement.body, settlement.artifact ?? null, nowMs, rowId)
          : db
              .query(
                `UPDATE ops SET state = 'failed', error = ?, settled_at = ?
                   WHERE row_id = ? AND state = 'running'`,
              )
              .run(settlement.error, nowMs, rowId);
      return changed.changes > 0;
    },
    slot: (taskId: string, opSeq: number): string | undefined =>
      text(
        one("SELECT op_id FROM slots WHERE task_id = ? AND op_seq = ?", taskId, opSeq) ?? {},
        "op_id",
      ),
    reserveSlot: (taskId: string, opSeq: number, opId: string): void => {
      db.query("INSERT INTO slots (task_id, op_seq, op_id) VALUES (?, ?, ?)").run(
        taskId,
        opSeq,
        opId,
      );
    },
    requestRow: (requestId: string): string | undefined =>
      text(one("SELECT row_id FROM requests WHERE request_id = ?", requestId) ?? {}, "row_id"),
    addRequest: (requestId: string, rowId: string): void => {
      db.query("INSERT OR IGNORE INTO requests (request_id, row_id) VALUES (?, ?)").run(
        requestId,
        rowId,
      );
    },
    /** Drops a row as if it was never asked for, and names the requests that asked. */
    forget: (rowId: string): readonly string[] =>
      db
        .transaction(() => {
          const asked = db
            .query("DELETE FROM requests WHERE row_id = ? RETURNING request_id")
            .all(rowId);
          db.query("DELETE FROM ops WHERE row_id = ?").run(rowId);
          db.run("DELETE FROM slots WHERE op_id NOT IN (SELECT op_id FROM ops)");
          return asked.map((raw) => text(rawOf(raw), "request_id") ?? "");
        })
        .immediate(),
    /** Rows a worker left `running` were cut mid-run; their effect is unknown. */
    markCut: (nowMs: number): readonly string[] =>
      db
        .query(
          "UPDATE ops SET state = 'indeterminate', settled_at = ? WHERE state = 'running' RETURNING row_id",
        )
        .all(nowMs)
        .map((raw) => text(rawOf(raw), "row_id") ?? ""),
    /** Drops rows settled at or before `cutoff` and answers the artifacts no row holds any more. */
    purge: (cutoffMs: number): readonly string[] =>
      db
        .transaction(() => {
          const gone = db
            .query(
              "SELECT row_id, artifact FROM ops WHERE settled_at IS NOT NULL AND settled_at <= ?",
            )
            .all(cutoffMs)
            .map(rawOf);
          for (const raw of gone) {
            const rowId = text(raw, "row_id") ?? "";
            db.query("DELETE FROM requests WHERE row_id = ?").run(rowId);
            db.query("DELETE FROM ops WHERE row_id = ?").run(rowId);
          }
          // Re-driven reads share one slot over several rows: it goes with the last of them.
          db.run("DELETE FROM slots WHERE op_id NOT IN (SELECT op_id FROM ops)");
          const shas = new Set(gone.flatMap((raw) => text(raw, "artifact") ?? []));
          return [...shas].filter(
            (sha) => one("SELECT 1 AS held FROM ops WHERE artifact = ?", sha) === undefined,
          );
        })
        .immediate(),
    close: (): void => db.close(),
  };
};

export type Store = ReturnType<typeof openStore>;
