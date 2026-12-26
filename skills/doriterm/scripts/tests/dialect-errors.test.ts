import { describe, expect, test } from "bun:test";
import {
  BunshinSessionError,
  FanoutTimeoutError,
  MachineNotFoundError,
  isKind as isBunshinKind,
} from "../src/bunshin/errors.ts";
import { KINDS } from "../src/dialect/kinds.ts";
import { coreError, DoritermError, hasCode, isKind } from "../src/errors.ts";

describe("dt error kinds (#24 sections 6 and 8.1)", () => {
  const ROWS: readonly (readonly [string, string])[] = [
    ["hc_unreachable", "unreachable"],
    ["host_unreachable", "unreachable"],
    ["unreachable", "unreachable"],
    ["missing", "not_found"],
    ["machine_unknown", "not_found"],
    ["not_found", "not_found"],
    ["hc_timeout", "timeout"],
    ["host_timeout", "timeout"],
    ["conflict", "busy"],
    ["op_conflict", "wrong_state"],
    ["blocked", "wrong_state"],
    ["status_mismatch", "wrong_state"],
    ["finished", "wrong_state"],
    ["hc_failed", "outcome_unknown"],
    ["hc_error", "failed"],
    ["host_failed", "outcome_unknown"],
    ["host_refused", "failed"],
    ["enroll_failed", "failed"],
    ["bad_reply", "bug"],
    ["journal", "bug"],
    ["host_state_corrupt", "bug"],
    ["unexpected_variant", "bug"],
    ["protected", "protected"],
    ["too_large", "too_large"],
    ["usage", "usage"],
    ["name_taken", "name_taken"],
    ["unsupported", "unsupported"],
    ["edit_failed", "usage"],
    ["a_code_nobody_listed", "failed"],
  ];

  test.each(ROWS)("code %s is kind %s, the precise name kept in code", (code, kind) => {
    const error = coreError(code, "said");

    expect([error.kind, error.code]).toEqual([kind, code]);
    expect(KINDS).toContain(error.kind);
  });

  test("only unreachable, timeout and busy are retryable", () => {
    const retryable = ROWS.filter(([code]) => coreError(code, "x").retryable).map(([, k]) => k);

    expect(new Set(retryable)).toEqual(new Set(["unreachable", "timeout", "busy"]));
  });

  test("isKind takes a kind; hasCode takes the precise name", () => {
    const error = new DoritermError("machine_unknown", "no machine named x", "list them");

    expect([isKind(error, "not_found"), isKind(error, "usage")]).toEqual([true, false]);
    expect([hasCode(error, "machine_unknown"), hasCode(error, "missing")]).toEqual([true, false]);
  });

  test("isKind with a name that is no kind is usage listing the kinds", () => {
    const thrown = (() => {
      try {
        return Reflect.apply(isKind, undefined, [new DoritermError("missing", "x", "y"), "nope"]);
      } catch (error) {
        return error;
      }
    })();

    expect(thrown).toMatchObject({ kind: "usage", hint: expect.stringContaining("not_found") });
  });
});

describe("herdr-bunshin error kinds (#24 section 6)", () => {
  test("every named error is one BunshinError with a kind, a code and retryable", () => {
    const errors = [
      new MachineNotFoundError("x"),
      new FanoutTimeoutError("a", "id", "timeoutSeconds 1"),
    ];

    expect(errors.map((error) => [error.kind, error.code, error.retryable])).toEqual([
      ["not_found", "machine_not_found", false],
      ["timeout", "fanout_timeout", true],
    ]);
    expect(isBunshinKind(errors[0], "not_found")).toBe(true);
  });

  test("a session error keeps the kind and hint of what failed, or names a missing path", () => {
    const wrapped = new BunshinSessionError("exec", "box", new FanoutTimeoutError("a", "i", "t"));
    const missing = new BunshinSessionError("read", "box", new Error("ENOENT: no such file"));
    const other = new BunshinSessionError("read", "box", new Error("something else"));

    expect([wrapped.kind, missing.kind, other.kind]).toEqual(["timeout", "not_found", "failed"]);
  });
});
