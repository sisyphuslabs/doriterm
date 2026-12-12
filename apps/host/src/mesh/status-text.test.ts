import { describe, expect, test } from "bun:test";
import { LOG_WARN_RECORDS, MAX_OPEN_RECORDS, MAX_RECORDS } from "@doriface/mesh";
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
    const full = { ...withRecords(MAX_RECORDS), sync: "stuck" as const };
    const text = formatMeshStatus({ ...full, stuck: [{ kind: "log_full", records: MAX_RECORDS }] });
    expect(text).toContain(`STUCK: mesh log full (${MAX_RECORDS}): no record fits any more, removals included`);
    expect(text).not.toContain("only removals");
  });
});
