import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { LoggedEvent, LoggedTopic } from "../src/bunshin/wire.ts";
import { count, parseJson, rawOf, text, type Raw } from "../src/json.ts";
import type { Clock } from "./clock.ts";

/** bunshin's hub keeps at most 256 undelivered events per subscriber (hub-core mesh/events.ts:41). */
export const EVENT_LOG_CAP = 256;

export type EventPage = {
  readonly head: number;
  readonly gap: boolean;
  readonly events: readonly LoggedEvent[];
};

const SCHEMA = `CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, topic TEXT NOT NULL, at INTEGER NOT NULL, payload TEXT NOT NULL)`;

const topicOf = (value: string | undefined): LoggedTopic =>
  value === "message" ? "message" : "job";

const eventOf = (raw: Raw): LoggedEvent => ({
  seq: count(raw, "seq") ?? 0,
  topic: topicOf(text(raw, "topic")),
  at: count(raw, "at") ?? 0,
  payload: parseJson(text(raw, "payload") ?? "null"),
});

/**
 * The machine's event feed, a table of its own in the worker's store.db. AUTOINCREMENT keeps a seq
 * from ever being handed out twice, also after the rows below it were dropped.
 */
export const openEventLog = (path: string, clock: Clock, cap = EVENT_LOG_CAP) => {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new Database(path, { create: true, strict: true });
  db.run("PRAGMA journal_mode = WAL");
  db.run("PRAGMA busy_timeout = 5000");
  db.run(SCHEMA);
  const wakers = new Set<() => void>();

  const scalar = (sql: string): number | undefined => count(rawOf(db.query(sql).get()), "value");
  const head = (): number =>
    scalar("SELECT seq AS value FROM sqlite_sequence WHERE name = 'events'") ?? 0;

  const rows = (afterSeq: number, limit: number): readonly LoggedEvent[] =>
    db
      .query("SELECT seq, topic, at, payload FROM events WHERE seq > ? ORDER BY seq LIMIT ?")
      .all(afterSeq, limit)
      .map((row) => eventOf(rawOf(row)));

  return {
    append: (topic: LoggedTopic, payload: unknown): number => {
      const seq = db.transaction(() => {
        db.query("INSERT INTO events (topic, at, payload) VALUES (?, ?, ?)").run(
          topic,
          clock.now(),
          JSON.stringify(payload),
        );
        const added = head();
        db.query("DELETE FROM events WHERE seq <= ?").run(added - cap);
        return added;
      })();
      for (const wake of [...wakers]) wake();
      return seq;
    },
    head,
    /**
     * The events after `afterSeq`. A cursor the log no longer reaches (older than what it keeps,
     * or past its head, as after the store was replaced) is a gap: the page then starts at the
     * oldest event kept.
     */
    read: (afterSeq: number, limit: number): EventPage => {
      const last = head();
      const oldest = scalar("SELECT MIN(seq) AS value FROM events") ?? last + 1;
      const gap = afterSeq > last || (afterSeq < last && afterSeq < oldest - 1);
      return { head: last, gap, events: rows(gap ? oldest - 1 : afterSeq, limit) };
    },
    onAppend: (wake: () => void): (() => void) => {
      wakers.add(wake);
      return () => wakers.delete(wake);
    },
    close: (): void => {
      for (const wake of [...wakers]) wake();
      wakers.clear();
      db.close();
    },
  };
};

export type EventLog = ReturnType<typeof openEventLog>;
