import { afterEach, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JoinLog, NOTICE_MS } from "./join-log.ts";

const dir = mkdtempSync(join(tmpdir(), "dh-join-log-"));
let members: readonly string[] = ["h"];
const joinLog = () => new JoinLog(dir, (hostId) => members.includes(hostId));
const JOIN = { hostId: "h", name: "studio", admittedBy: "a", fingerprint: "1A2B" };

afterEach(() => {
  setSystemTime();
  members = ["h"];
  rmSync(join(dir, "mesh-joins.json"), { force: true });
});

test("an entry stands for 7 days, one nobody was asked about for as long as the machine is a member", () => {
  const joined = Date.parse("2026-11-02T12:00:00.000Z");
  setSystemTime(new Date(joined));
  joinLog().add(JOIN, false);
  joinLog().add({ ...JOIN, name: "unasked", unasked: true }, false);
  const names = (at: number) =>
    joinLog()
      .standing(new Date(at))
      .map((entry) => entry.name);
  expect(names(joined + NOTICE_MS - 1)).toEqual(["studio", "unasked"]);
  expect(names(joined + NOTICE_MS)).toEqual(["unasked"]);
  setSystemTime(new Date(joined + NOTICE_MS));
  joinLog().add({ ...JOIN, name: "later" }, false);
  expect(names(joined + NOTICE_MS)).toEqual(["unasked", "later"]);
  // Once it is no member, its days decide: over for the first, not for the one that joined just now.
  members = [];
  expect(names(joined + NOTICE_MS)).toEqual(["later"]);
  expect(names(joined + NOTICE_MS - 1)).toEqual(["unasked", "later"]);
  expect(statSync(join(dir, "mesh-joins.json")).mode & 0o777).toBe(0o600);
});

test("the same machine joining again is another entry, so a dismissed notice does not hide it", () => {
  const log = joinLog();
  log.add({ ...JOIN, unasked: true }, false);
  log.add({ ...JOIN, unasked: true }, false);
  expect(new Set(log.standing(new Date()).map((entry) => entry.id)).size).toBe(2);
});
