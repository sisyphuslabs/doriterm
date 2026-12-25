import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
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
const ENTRY = { hostId: HOST, name: "laptop", admittedBy: ADMITTER, fingerprint: FINGERPRINT };
const T0 = new Date("2026-11-03T12:00:00.000Z");

describe("the host's join record", () => {
  test("add writes a private { version: 1, joins } file with a new id and 7 days", () => {
    setSystemTime(T0);
    const dir = scratch();
    const log = new JoinLog(dir);
    log.add(ENTRY, false);
    log.add({ ...ENTRY, name: "tablet" }, false);
    const path = join(dir, "mesh-joins.json");
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const file = JSON.parse(readFileSync(path, "utf8"));
    expect(file.version).toBe(1);
    expect(file.joins).toHaveLength(2);
    const [first, second] = file.joins;
    expect(first).toMatchObject({
      hostId: HOST,
      name: "laptop",
      admittedBy: ADMITTER,
      fingerprint: FINGERPRINT,
      seenAt: "2026-11-03T12:00:00.000Z",
      until: "2026-11-10T12:00:00.000Z",
    });
    expect(first.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(second.id).not.toBe(first.id);
    expect(NOTICE_MS).toBe(7 * 24 * 60 * 60 * 1000);
  });

  test("standing keeps an entry for 7 days and leaves it out at the end of the seventh day", () => {
    setSystemTime(T0);
    const log = new JoinLog(scratch());
    log.add(ENTRY, false);
    expect(log.standing(new Date(T0.getTime() + NOTICE_MS - 1))).toHaveLength(1);
    expect(log.standing(new Date(T0.getTime() + NOTICE_MS))).toEqual([]);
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
    writeFileSync(path, "{not json");
    expect(log.standing(T0)).toEqual([]);
    writeFileSync(path, JSON.stringify({ version: 2, joins: [valid] }));
    expect(log.standing(T0)).toEqual([]);
    log.add(ENTRY, false);
    expect(log.standing(T0)).toHaveLength(1);
  });

  test("add keeps entries within their days and drops those whose days are over", () => {
    const dir = scratch();
    const log = new JoinLog(dir);
    setSystemTime(T0);
    log.add(ENTRY, false);
    setSystemTime(new Date(T0.getTime() + 6 * 24 * 60 * 60 * 1000));
    log.add({ ...ENTRY, name: "tablet" }, false);
    expect(log.standing(new Date(T0.getTime() + 6 * 24 * 60 * 60 * 1000))).toHaveLength(2);
    setSystemTime(new Date(T0.getTime() + 8 * 24 * 60 * 60 * 1000));
    log.add({ ...ENTRY, name: "phone" }, false);
    const names = log.standing(new Date(T0.getTime() + 8 * 24 * 60 * 60 * 1000)).map((entry) => entry.name);
    expect(names).toContain("phone");
    expect(names).not.toContain("laptop");
  });
});
