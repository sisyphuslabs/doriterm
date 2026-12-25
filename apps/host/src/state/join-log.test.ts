import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JoinLog, NOTICE_MS } from "./join-log.ts";

const dirs: string[] = [];
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "dh-join-log-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  setSystemTime();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const HOST = "a".repeat(26);
const ADMITTER = "b".repeat(26);
const FINGERPRINT = "3FA9 4C0E 7B21 D855 9E10 0A2B 44C1 9F3E 5D6A 7788";
const ENTRY = { id: "admit-1", hostId: HOST, name: "laptop", admittedBy: ADMITTER, fingerprint: FINGERPRINT };
const T0 = new Date("2026-11-03T12:00:00.000Z");

describe("the host's join record", () => {
  test("add writes a private { version: 1, joins } file with the given id and 7 days", () => {
    setSystemTime(T0);
    const dir = scratch();
    const log = new JoinLog(dir);
    log.add(ENTRY, false);
    log.add({ ...ENTRY, id: "admit-2", name: "tablet" }, false);
    const path = join(dir, "mesh-joins.json");
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const file = JSON.parse(readFileSync(path, "utf8"));
    expect(file.version).toBe(1);
    expect(file.joins).toHaveLength(2);
    const [first, second] = file.joins;
    expect(first).toMatchObject({
      id: "admit-1",
      hostId: HOST,
      name: "laptop",
      admittedBy: ADMITTER,
      fingerprint: FINGERPRINT,
      seenAt: "2026-11-03T12:00:00.000Z",
      until: "2026-11-10T12:00:00.000Z",
    });
    expect(second.id).toBe("admit-2");
    expect(NOTICE_MS).toBe(7 * 24 * 60 * 60 * 1000);
  });

  test("addAll keeps the existing entry when its id is already there, so its days do not start again", () => {
    setSystemTime(T0);
    const log = new JoinLog(scratch());
    log.add(ENTRY, false);
    setSystemTime(new Date(T0.getTime() + 2 * 24 * 60 * 60 * 1000));
    log.addAll(
      [
        { ...ENTRY, name: "renamed" },
        { ...ENTRY, id: "admit-2", name: "tablet" },
      ],
      false,
    );
    const entries = log.standing(new Date(T0.getTime() + 2 * 24 * 60 * 60 * 1000));
    expect(entries.map((entry) => [entry.id, entry.name, entry.seenAt])).toEqual([
      ["admit-1", "laptop", "2026-11-03T12:00:00.000Z"],
      ["admit-2", "tablet", "2026-11-05T12:00:00.000Z"],
    ]);
  });

  test("standing keeps an entry for 7 days and leaves it out at the end of the seventh day", () => {
    setSystemTime(T0);
    const log = new JoinLog(scratch());
    log.add(ENTRY, false);
    expect(log.standing(new Date(T0.getTime() + NOTICE_MS - 1))).toHaveLength(1);
    expect(log.standing(new Date(T0.getTime() + NOTICE_MS))).toEqual([]);
  });

  test("an entry nobody was asked about stands past its 7 days while its machine is a member, through a later write too", () => {
    let members: readonly string[] = [HOST];
    const joinLog = new JoinLog(scratch(), undefined, (hostId) => members.includes(hostId));
    setSystemTime(T0);
    joinLog.addAll(
      [
        { ...ENTRY, unasked: true },
        { ...ENTRY, id: "admit-2" },
      ],
      false,
    );
    const later = new Date(T0.getTime() + NOTICE_MS + 24 * 60 * 60 * 1000);
    const ids = () => joinLog.standing(later).map((entry) => entry.id);
    expect(ids()).toEqual(["admit-1"]);
    setSystemTime(later);
    // The same machine that joins again has an entry of its own, which no earlier dismissal hides.
    joinLog.add({ ...ENTRY, id: "admit-3", unasked: true }, false);
    expect(ids()).toEqual(["admit-1", "admit-3"]);
    members = [];
    expect(ids()).toEqual(["admit-3"]);
  });

  test("standing leaves out damaged entries and reads a damaged file as empty, and add still records", () => {
    setSystemTime(T0);
    const dir = scratch();
    const path = join(dir, "mesh-joins.json");
    const valid = {
      id: "a1",
      hostId: HOST,
      name: "laptop",
      admittedBy: ADMITTER,
      fingerprint: FINGERPRINT,
      seenAt: T0.toISOString(),
      until: new Date(T0.getTime() + NOTICE_MS).toISOString(),
    };
    writeFileSync(
      path,
      JSON.stringify({
        version: 1,
        joins: [
          valid,
          { ...valid, id: "" },
          { ...valid, hostId: "not-a-host-id" },
          { ...valid, fingerprint: "abc" },
          { ...valid, until: "soon" },
          { ...valid, name: "not a mesh name" },
          null,
        ],
      }),
    );
    const log = new JoinLog(dir);
    expect(log.standing(T0)).toEqual([valid]);
    expect(log.snapshot(T0).problem).toBe("damaged");
    writeFileSync(path, "{not json");
    expect(log.standing(T0)).toEqual([]);
    expect(log.snapshot(T0).problem).toBe("damaged");
    writeFileSync(path, JSON.stringify({ version: 2, joins: [valid] }));
    expect(log.standing(T0)).toEqual([]);
    expect(log.snapshot(T0).problem).toBe("damaged");
    log.add(ENTRY, false);
    expect(log.standing(T0)).toHaveLength(1);
    expect(log.snapshot(T0).problem).toBe("damaged");
    expect(log.snapshot(new Date(T0.getTime() + NOTICE_MS)).problem).toBeUndefined();
  });

  test("add keeps entries within their days and drops those whose days are over", () => {
    const dir = scratch();
    const log = new JoinLog(dir);
    setSystemTime(T0);
    log.add(ENTRY, false);
    setSystemTime(new Date(T0.getTime() + 6 * 24 * 60 * 60 * 1000));
    log.add({ ...ENTRY, id: "admit-2", name: "tablet" }, false);
    expect(log.standing(new Date(T0.getTime() + 6 * 24 * 60 * 60 * 1000))).toHaveLength(2);
    setSystemTime(new Date(T0.getTime() + 8 * 24 * 60 * 60 * 1000));
    log.add({ ...ENTRY, id: "admit-3", name: "phone" }, false);
    const names = log.standing(new Date(T0.getTime() + 8 * 24 * 60 * 60 * 1000)).map((entry) => entry.name);
    expect(names).toContain("phone");
    expect(names).not.toContain("laptop");
  });

  test("a damaged file logs one plain line without its content, and a new add replaces it", () => {
    setSystemTime(T0);
    const dir = scratch();
    const path = join(dir, "mesh-joins.json");
    writeFileSync(path, '{not json "hidden-value"');
    const logs: string[] = [];
    const log = new JoinLog(dir, (line) => void logs.push(line));
    expect(log.standing(T0)).toEqual([]);
    expect(log.standing(T0)).toEqual([]);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("mesh-joins.json");
    expect(logs[0]).not.toContain("hidden-value");
    log.add(ENTRY, false);
    expect(logs).toHaveLength(1);
    expect(log.standing(T0)).toHaveLength(1);
  });

  test("a damaged record written over keeps warning for 7 days, through a restart and another write", () => {
    setSystemTime(T0);
    const dir = scratch();
    const path = join(dir, "mesh-joins.json");
    writeFileSync(path, "{not json");
    const log = new JoinLog(dir);
    expect(log.snapshot(T0).problem).toBe("damaged");
    log.add({ ...ENTRY, id: "admit-new", name: "tablet" }, false);
    expect(JSON.parse(readFileSync(path, "utf8")).lostAt).toBe(T0.toISOString());
    const expected = [expect.objectContaining({ id: "admit-new" })];
    expect(log.snapshot(T0)).toMatchObject({ problem: "damaged", notices: expected });
    setSystemTime(new Date(T0.getTime() + 2 * 24 * 60 * 60 * 1000));
    log.add({ ...ENTRY, id: "admit-2", name: "phone" }, false);
    expect(JSON.parse(readFileSync(path, "utf8")).lostAt).toBe(T0.toISOString());
    const restarted = new JoinLog(dir);
    expect(restarted.snapshot(new Date(T0.getTime() + NOTICE_MS - 1)).problem).toBe("damaged");
    expect(restarted.snapshot(new Date(T0.getTime() + NOTICE_MS)).problem).toBeUndefined();
  });

  test("one unreadable entry warns and keeps the good entries listed", () => {
    setSystemTime(T0);
    const dir = scratch();
    const path = join(dir, "mesh-joins.json");
    const valid = {
      id: "a1",
      hostId: HOST,
      name: "laptop",
      admittedBy: ADMITTER,
      fingerprint: FINGERPRINT,
      seenAt: T0.toISOString(),
      until: new Date(T0.getTime() + NOTICE_MS).toISOString(),
    };
    writeFileSync(path, JSON.stringify({ version: 1, joins: [valid, { ...valid, id: "bad", until: "soon" }] }));
    const log = new JoinLog(dir);
    expect(log.snapshot(T0)).toMatchObject({ problem: "damaged", notices: [valid] });
    log.add({ ...ENTRY, id: "admit-2", name: "tablet" }, false);
    expect(JSON.parse(readFileSync(path, "utf8")).lostAt).toBe(T0.toISOString());
    expect(log.snapshot(new Date(T0.getTime() + 1)).problem).toBe("damaged");
  });

  test("a damaged lostAt does not silence the warning, and the next write restores the seven days", () => {
    setSystemTime(T0);
    const dir = scratch();
    const path = join(dir, "mesh-joins.json");
    const valid = {
      id: "a1",
      hostId: HOST,
      name: "laptop",
      admittedBy: ADMITTER,
      fingerprint: FINGERPRINT,
      seenAt: T0.toISOString(),
      until: new Date(T0.getTime() + NOTICE_MS).toISOString(),
    };
    writeFileSync(path, JSON.stringify({ version: 1, joins: [valid], lostAt: "soon" }));
    const log = new JoinLog(dir);
    expect(log.snapshot(T0)).toMatchObject({ problem: "damaged", notices: [valid] });
    log.add({ ...ENTRY, id: "admit-2", name: "tablet" }, false);
    expect(JSON.parse(readFileSync(path, "utf8")).lostAt).toBe(T0.toISOString());
    expect(log.snapshot(new Date(T0.getTime() + NOTICE_MS - 1)).problem).toBe("damaged");
    expect(log.snapshot(new Date(T0.getTime() + NOTICE_MS)).problem).toBeUndefined();
  });

  test.skipIf(process.platform === "win32")(
    "an I/O read error logs one line, keeps the host working and leaves the file untouched",
    () => {
      setSystemTime(T0);
      const dir = scratch();
      const path = join(dir, "mesh-joins.json");
      new JoinLog(dir).add(ENTRY, false);
      const before = readFileSync(path, "utf8");
      const logs: string[] = [];
      const log = new JoinLog(dir, (line) => void logs.push(line));
      chmodSync(path, 0o000);
      try {
        expect(log.standing(T0)).toEqual([]);
        expect(log.standing(T0)).toEqual([]);
        expect(log.snapshot(T0).problem).toBe("unreadable");
        expect(logs).toHaveLength(1);
        expect(logs[0]).toContain("mesh-joins.json");
        expect(log.addAll([{ ...ENTRY, id: "admit-2" }], false)).toBe(false);
        expect(logs).toHaveLength(1);
      } finally {
        chmodSync(path, 0o600);
      }
      expect(readFileSync(path, "utf8")).toBe(before);
    },
  );
});
