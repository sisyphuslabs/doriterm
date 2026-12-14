import { describe, expect, test } from "bun:test";
import { LOG_WARN_RECORDS, MAX_OPEN_RECORDS, MAX_RECORDS } from "@doriface/mesh";
import { logFillingText, logFullText } from "./log-capacity.ts";

describe("the app's mesh log capacity wording", () => {
  test("warns only past half the log and below the open cap", () => {
    expect(logFillingText(undefined)).toBeUndefined();
    expect(logFillingText(LOG_WARN_RECORDS)).toBeUndefined();
    expect(logFillingText(LOG_WARN_RECORDS + 1)).toContain("Past 3840, only removing a machine still fits.");
    expect(logFillingText(MAX_OPEN_RECORDS - 1)).toContain(`It holds ${MAX_OPEN_RECORDS - 1} of ${MAX_RECORDS}`);
    expect(logFillingText(MAX_OPEN_RECORDS)).toBeUndefined();
  });

  test("a full open log promises a removal; a log at the hard cap promises nothing", () => {
    expect(logFullText(MAX_OPEN_RECORDS)).toContain("Only removing a machine still fits.");
    expect(logFullText(MAX_RECORDS - 1)).toContain("Only removing a machine still fits.");
    expect(logFullText(MAX_RECORDS)).toBe(
      `The mesh log is full (${MAX_RECORDS} records). Nothing more fits, removals included.`,
    );
  });
});
