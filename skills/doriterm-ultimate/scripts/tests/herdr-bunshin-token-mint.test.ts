import { describe, expect, test } from "bun:test";
import {
  CapabilityMintRequestError,
  MAX_CAPABILITY_TTL_MS,
  grantBody,
  parseMintInput,
} from "../src/bunshin/capability-token-mint.ts";

const NOW = 1_700_000_000_000;
const base = { machineId: "m1", allowedOps: ["fs.read"], pathJail: "/srv" };
const authority = {
  issuer: "herdr-bunshin",
  accountId: "k1",
  machineId: "m1",
  now: NOW,
  nonce: "n1",
};

const refusal = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    if (error instanceof CapabilityMintRequestError)
      return { field: error.field, message: error.message };
    throw error;
  }
  throw new Error("expected a CapabilityMintRequestError");
};

describe("the mint input, as the hub reads it", () => {
  test("defaults: one hour, no constraints, no task, no notBefore", () => {
    expect(parseMintInput(base)).toEqual({
      ...base,
      argConstraints: {},
      ttlMs: 3_600_000,
    });
  });

  test("ttlMs is an integer from 1 to 24 h", () => {
    expect(parseMintInput({ ...base, ttlMs: 1 }).ttlMs).toBe(1);
    expect(parseMintInput({ ...base, ttlMs: MAX_CAPABILITY_TTL_MS }).ttlMs).toBe(
      MAX_CAPABILITY_TTL_MS,
    );
    for (const ttlMs of [0, MAX_CAPABILITY_TTL_MS + 1, 1.5, "60"]) {
      expect(refusal(() => parseMintInput({ ...base, ttlMs }))).toEqual({
        field: "ttlMs",
        message: "ttlMs must be an integer between 1 and 86400000",
      });
    }
  });

  test("required fields, each with the hub's message", () => {
    expect(refusal(() => parseMintInput([]))).toEqual({
      field: "body",
      message: "request body must be a JSON object",
    });
    expect(refusal(() => parseMintInput({ ...base, machineId: "" }))).toEqual({
      field: "machineId",
      message: "machineId must be a non-empty string",
    });
    expect(refusal(() => parseMintInput({ ...base, allowedOps: ["fs.read", ""] }))).toEqual({
      field: "allowedOps",
      message: "allowedOps must be an array of non-empty strings",
    });
    expect(refusal(() => parseMintInput({ ...base, pathJail: "srv" }))).toEqual({
      field: "pathJail",
      message: "pathJail must be an absolute path",
    });
  });

  test("taskId and notBefore are read first, so their errors win", () => {
    expect(refusal(() => parseMintInput({ taskId: "", notBefore: -1 }))).toEqual({
      field: "taskId",
      message: "taskId must be a non-empty string when provided",
    });
    expect(refusal(() => parseMintInput({ notBefore: -1 }))).toEqual({
      field: "notBefore",
      message: "notBefore must be a non-negative safe integer when provided",
    });
  });

  test("a constraint must be one of the five kinds, and a range must be ordered", () => {
    const parsed = parseMintInput({
      ...base,
      argConstraints: { n: { kind: "range", min: 2, max: 2 } },
    });
    expect(parsed.argConstraints).toEqual({ n: { kind: "range", min: 2, max: 2 } });
    for (const constraint of [
      { kind: "range", min: 3, max: 2 },
      { kind: "glob" },
      { kind: "any", x: 1 },
    ]) {
      expect(refusal(() => parseMintInput({ ...base, argConstraints: { n: constraint } }))).toEqual(
        {
          field: "argConstraints",
          message: 'argConstraints["n"] must be a valid D5 constraint',
        },
      );
    }
  });
});

describe("the body a mint signs", () => {
  test("notBefore defaults to 30 s before now, never below zero; expiry is now plus ttl", () => {
    const body = grantBody(parseMintInput(base), authority);
    expect(body.notBefore).toBe(NOW - 30_000);
    expect(body.expiry).toBe(NOW + 3_600_000);
    expect(grantBody(parseMintInput(base), { ...authority, now: 10 }).notBefore).toBe(0);
    expect(body).not.toHaveProperty("taskId");
    expect(grantBody(parseMintInput({ ...base, taskId: "t" }), authority).taskId).toBe("t");
  });

  test("notBefore at or after expiry, and an unsafe expiry, are refused", () => {
    expect(
      refusal(() =>
        grantBody(parseMintInput({ ...base, ttlMs: 10, notBefore: NOW + 10 }), authority),
      ),
    ).toEqual({ field: "notBefore", message: "notBefore must be earlier than expiry" });
    expect(
      grantBody(parseMintInput({ ...base, ttlMs: 10, notBefore: NOW + 9 }), authority).notBefore,
    ).toBe(NOW + 9);
    expect(
      refusal(() =>
        grantBody(parseMintInput(base), { ...authority, now: Number.MAX_SAFE_INTEGER }),
      ),
    ).toEqual({ field: "ttlMs", message: "ttlMs produces an unsafe expiry" });
  });

  test("an op the catalog lacks is refused; the disruptive marker is not an op but is allowed", () => {
    expect(
      grantBody(parseMintInput({ ...base, allowedOps: ["agent.restart", "disruptive"] }), authority)
        .allowedOps,
    ).toEqual(["agent.restart", "disruptive"]);
    expect(
      refusal(() => grantBody(parseMintInput({ ...base, allowedOps: ["fs.nuke"] }), authority)),
    ).toEqual({
      field: "allowedOps",
      message: 'allowedOps contains unsupported operation "fs.nuke"',
    });
  });

  test("a token for another machine is not minted here", () => {
    expect(
      refusal(() => grantBody(parseMintInput({ ...base, machineId: "m2" }), authority)),
    ).toEqual({
      field: "machineId",
      message: "machine is not enrolled for this account",
    });
  });
});
