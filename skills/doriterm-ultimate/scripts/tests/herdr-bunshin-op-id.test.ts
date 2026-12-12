import { expect, test } from "bun:test";
import { canonicalizeJson, JsonCanonicalizationError } from "../src/bunshin/jcs.ts";
import { computeOpId, computeWireOpId } from "../src/bunshin/op-id.ts";

// Expected values were produced by bunshin's own functions at ef8b2205.
test("a step's op id is bunshin's", () => {
  const draws = [{ kind: "now", value: 5 }];
  expect(computeOpId("task-1", 0, "step", { name: "build", draws })).toBe(
    "0963bf4dcfaae026597e597570dd43fb395c87fb0fe874b83b6432fa8d3302c8",
  );
});

test("missing args hash as their own marker, not as null", () => {
  expect(computeOpId("task-1", 3, "echo", undefined)).toBe(
    "e49f1997592d20b79ca731bc27c27d970ec277a9b9be4aa0f92f6d73766d9794",
  );
  expect(computeOpId("task-1", 3, "echo", null)).not.toBe(
    computeOpId("task-1", 3, "echo", undefined),
  );
});

test("a wire op id is bunshin's and does not depend on key order", () => {
  const expected = "df93955934b1115c3db69fca07cbe68a0393eb410d26d91ef6f04e0e4287e2cb";
  expect(
    computeWireOpId("machine-a", "task-1", 0, "shell", {
      command: "echo hi",
      env: { B: "2", A: "1" },
    }),
  ).toBe(expected);
  expect(
    computeWireOpId("machine-a", "task-1", 0, "shell", {
      env: { A: "1", B: "2" },
      command: "echo hi",
    }),
  ).toBe(expected);
  expect(computeWireOpId("machine-a", "task-1", 1, "echo", undefined)).toBe(
    "cdf7b47d17c7cc322b0222cfad98269c816289948513cd026bebc28c03c2b40c",
  );
});

test("the same call to another machine has another op id", () => {
  const args = { command: "echo hi" };
  expect(computeWireOpId("machine-b", "task-1", 0, "shell", args)).not.toBe(
    computeWireOpId("machine-a", "task-1", 0, "shell", args),
  );
});

test("canonical JSON sorts keys by code unit and refuses what JSON cannot carry", () => {
  expect(canonicalizeJson({ b: [1, "x", null, true], a: { "\u00e9": 1, e: 2, Z: "\n" } })).toBe(
    '{"a":{"Z":"\\n","e":2,"é":1},"b":[1,"x",null,true]}',
  );
  expect(() => canonicalizeJson(undefined)).toThrow(JsonCanonicalizationError);
});
