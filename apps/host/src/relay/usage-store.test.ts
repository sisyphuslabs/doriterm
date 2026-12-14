import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_ROWS_PER_DAY, USAGE_FILE, UsageStore } from "./usage-store.ts";

let stateDir: string;
let lines: string[];
const store = (): UsageStore => new UsageStore(stateDir, (line) => lines.push(line));
const row = (peer: string, received: number) => ({
  peer,
  kind: "hc",
  relay: "https://relay.example",
  received,
  sent: 0,
});

beforeEach(() => {
  stateDir = mkdtempSync(join(tmpdir(), "dh-usage-store-"));
  lines = [];
});

afterEach(() => rmSync(stateDir, { recursive: true, force: true }));

describe("the relay usage file", () => {
  test("is missing before the first flush, which reads as no days", () => {
    expect(store().load()).toEqual([]);
    expect(lines).toEqual([]);
  });

  test("round-trips the days, owner-only and with no temporary file left beside it", () => {
    const days = [{ day: "2026-12-01", rows: [row("a", 5)] }];
    store().save(days);
    expect(store().load()).toEqual(days);
    expect(readdirSync(stateDir)).toEqual([USAGE_FILE]);
    if (process.platform !== "win32") expect(statSync(join(stateDir, USAGE_FILE)).mode & 0o777).toBe(0o600);
  });

  test("a corrupt file reads as no days, says so once, and is replaced by the next save", () => {
    writeFileSync(join(stateDir, USAGE_FILE), "{ not json");
    const reader = store();
    expect(reader.load()).toEqual([]);
    expect(lines).toHaveLength(1);
    reader.save([{ day: "2026-12-02", rows: [row("a", 1)] }]);
    expect(store().load()).toEqual([{ day: "2026-12-02", rows: [row("a", 1)] }]);
  });

  test("drops malformed entries and keeps the rest", () => {
    const file = {
      v: 1,
      days: [
        { day: "2026-12-01", rows: [row("a", 1), { peer: "b", received: -1 }] },
        { day: "not a day", rows: [] },
      ],
    };
    writeFileSync(join(stateDir, USAGE_FILE), JSON.stringify(file));
    expect(store().load()).toEqual([{ day: "2026-12-01", rows: [row("a", 1)] }]);
  });

  test("bounds each day's rows, folding the smallest into one other row", () => {
    const rows = Array.from({ length: MAX_ROWS_PER_DAY + 5 }, (_, index) => row(`p${index}`, index + 1));
    store().save([{ day: "2026-12-01", rows }]);
    const [day] = store().load();
    expect(day?.rows).toHaveLength(MAX_ROWS_PER_DAY);
    const other = day?.rows.find((entry) => entry.peer === "other");
    expect(other).toEqual({ peer: "other", kind: "other", relay: "other", received: 1 + 2 + 3 + 4 + 5 + 6, sent: 0 });
  });
});
