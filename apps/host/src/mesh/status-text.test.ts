import { describe, expect, test } from "bun:test";
import { LOG_WARN_RECORDS, MAX_OPEN_RECORDS, MAX_STORED_RECORDS } from "@doriface/mesh";
import type { MeshStatus } from "@doriface/protocol";
import { formatMeshStatus } from "./status-text.ts";

const withRecords = (count: number | undefined): MeshStatus => ({
  v: 1,
  meshId: "q7m2k4xw2d3b5n6r6t7v3c2z4a",
  self: "s".repeat(26),
  generation: 1,
  sync: "ok",
  stuck: [],
  members: [],
  revoked: [],
  removed: [],
  notices: [],
  pending: [],
  budget: { waiting: 0, halvedUntil: null },
  ...(count === undefined ? {} : { records: { count, digest: "d".repeat(43) } }),
});

const warns = (status: MeshStatus): boolean => formatMeshStatus(status).includes("only removals fit");

describe("mesh status text: a filling log", () => {
  test("warns past half the log and below the open cap", () => {
    expect(warns(withRecords(LOG_WARN_RECORDS + 1))).toBe(true);
    expect(warns(withRecords(MAX_OPEN_RECORDS - 1))).toBe(true);
  });

  test("says nothing at half the log or from a host that does not send its record count", () => {
    expect(warns(withRecords(LOG_WARN_RECORDS))).toBe(false);
    expect(warns(withRecords(undefined))).toBe(false);
  });

  test("a full open log is a STUCK reason that names what still fits", () => {
    const full = { ...withRecords(MAX_OPEN_RECORDS), sync: "stuck" as const };
    const text = formatMeshStatus({ ...full, stuck: [{ kind: "log_full", records: MAX_OPEN_RECORDS }] });
    expect(text).toContain(`STUCK: mesh log full (${MAX_OPEN_RECORDS}): only removals of other members still fit`);
    expect(text.match(/only removals/g)).toHaveLength(1);
  });

  test("a log at the hard cap says nothing fits any more", () => {
    const full = { ...withRecords(MAX_STORED_RECORDS), sync: "stuck" as const };
    const text = formatMeshStatus({ ...full, stuck: [{ kind: "log_full", records: MAX_STORED_RECORDS }] });
    expect(text).toContain(`STUCK: mesh log full (${MAX_STORED_RECORDS}): no record fits any more, removals included`);
    expect(text).not.toContain("only removals");
  });

  test("prints a standing new-member notice with the name, admitter and fingerprint it had at the join", () => {
    const notice = {
      id: "notice-1",
      hostId: "h".repeat(26),
      name: "laptop",
      admittedBy: "s".repeat(26),
      fingerprint: "3FA9 4C0E 7B21 D855 9E10 0A2B 44C1 9F3E 5D6A 7788",
      seenAt: "2026-11-02T12:00:00.000Z",
      until: "2026-11-09T12:00:00.000Z",
    };
    const text = formatMeshStatus({ ...withRecords(undefined), notices: [notice] });
    expect(text).toContain(
      `new member: laptop joined via ${notice.admittedBy}, admitted by ${notice.admittedBy}, fingerprint ${notice.fingerprint}, ${notice.seenAt}`,
    );
    expect(text).not.toContain("more new members");
    expect(formatMeshStatus({ ...withRecords(undefined), notices: [notice], noticesMore: 5 })).toContain(
      `${notice.seenAt}\nand 5 more new members in the last 7 days`,
    );
  });

  test.each([
    [
      "damaged",
      "new-member notices may be missing: this host's record of new members was damaged, so earlier joins may be missing",
    ],
    ["unreadable", "new-member notices are unavailable: this host cannot read its record of new members"],
  ] as const)("says in plain words when the join record is %s", (problem, line) => {
    const text = formatMeshStatus({ ...withRecords(undefined), noticesProblem: problem });
    expect(text).toContain(line);
    expect(text).not.toContain("mesh-joins");
  });
});
