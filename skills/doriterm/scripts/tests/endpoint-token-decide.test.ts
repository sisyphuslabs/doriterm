import { describe, expect, test } from "bun:test";
import type { JailFs } from "../endpoint/tokens/path-jail.ts";
import { tokenDecider, type DecideInput } from "../endpoint/tokens/verify.ts";
import type { Constraint } from "../src/bunshin/capability-token.ts";
import {
  NATIVE_NOW,
  NATIVE_PUBLIC_KEY,
  NATIVE_VECTORS,
  OTHER_SEED,
  body,
  signed,
} from "./support/token-vectors.ts";

const EXISTING = new Set(["/", "/srv", "/srv/work", "/srv/work/a", "/etc"]);
const memoryFs: JailFs = {
  exists: (path) => EXISTING.has(path),
  realpath: (path) => (EXISTING.has(path) ? path : undefined),
  linkTarget: () => undefined,
  cwd: () => "/srv/work",
};

const revoked = new Set<string>();
const decide = tokenDecider({
  accountId: "acct-1",
  publicKey: NATIVE_PUBLIC_KEY,
  fs: memoryFs,
  isRevoked: (account, nonce) => revoked.has(`${account}/${nonce}`),
});

const call = (token: string | undefined, patch: Partial<DecideInput> = {}) =>
  decide({
    token,
    op: "fs.read",
    args: { path: "/srv/work/a" },
    taskId: undefined,
    machineId: "m1",
    now: NATIVE_NOW,
    ...patch,
  });

const reasonOf = async (token: string | undefined, patch: Partial<DecideInput> = {}) => {
  const decision = await call(token, patch);
  return decision === "allow" ? "allow" : decision.denied;
};

describe("who may call", () => {
  test("no token: the owner's authority, for reads and mutations alike", async () => {
    expect(await call(undefined)).toBe("allow");
    expect(await call(undefined, { op: "agent.restart", args: undefined })).toBe("allow");
  });

  test("bunshin's own token is admitted for what it grants", async () => {
    expect(await call(NATIVE_VECTORS[0].token)).toBe("allow");
    expect(await call(NATIVE_VECTORS[0].token, { op: "shell", args: { cmd: "ls -l" } })).toBe(
      "allow",
    );
  });

  test("a malformed string", async () => {
    expect(await call("not a token")).toEqual({
      denied: "malformed",
      message: "capability token is malformed: token must be a JSON object",
    });
  });

  test("signed by another key, or with a field changed after signing", async () => {
    expect(await call(await signed(body(), OTHER_SEED))).toEqual({
      denied: "bad_signature",
      message: "capability token signature is invalid",
    });
    const tampered = NATIVE_VECTORS[0].token.replace("1700003600000", "1700003600001");
    expect(await reasonOf(tampered)).toBe("bad_signature");
    const unpadded = NATIVE_VECTORS[0].token.replace(/"sig":"([^"]*)=="/, '"sig":"$1"');
    expect(await reasonOf(unpadded)).toBe("bad_signature");
    const trailingBits = NATIVE_VECTORS[0].token.replace('gCg=="', 'gCh=="');
    expect(Buffer.from("gCh=", "base64")).toEqual(Buffer.from("gCg=", "base64"));
    expect(await reasonOf(trailingBits)).toBe("bad_signature");
  });

  test("another account, another machine", async () => {
    expect(await call(await signed(body({ accountId: "acct-2" })))).toEqual({
      denied: "account_mismatch",
      message: "capability token accountId `acct-2` does not match `acct-1`",
    });
    expect(await call(await signed(body({ machineId: "m2" })))).toEqual({
      denied: "machine_mismatch",
      message: "capability token machineId `m2` does not match `m1`",
    });
  });

  test("a task-bound token serves only its task; an unbound one serves any", async () => {
    const bound = await signed(body({ taskId: "t1" }));
    expect(await reasonOf(bound, { taskId: "t1" })).toBe("allow");
    expect(await call(bound, { taskId: "t2" })).toEqual({
      denied: "task_mismatch",
      message: "capability token taskId does not match the invocation taskId",
    });
    expect(await reasonOf(bound)).toBe("task_mismatch");
    expect(await reasonOf(await signed(body()), { taskId: "t9" })).toBe("allow");
  });
});

describe("the validity window, to the millisecond", () => {
  test("from notBefore inclusive to expiry exclusive", async () => {
    const token = await signed(body({ notBefore: 1000, expiry: 2000 }));
    expect(await call(token, { now: 999 })).toEqual({
      denied: "not_yet_valid",
      message: "capability token is not yet valid or has expired",
    });
    expect(await reasonOf(token, { now: 1000 })).toBe("allow");
    expect(await reasonOf(token, { now: 1999 })).toBe("allow");
    expect(await reasonOf(token, { now: 2000 })).toBe("expired");
  });
});

describe("what a token grants", () => {
  test("an op it does not list, read or mutate", async () => {
    const token = await signed(body({ allowedOps: ["shell"] }));
    expect(await call(token)).toEqual({
      denied: "op_not_allowed",
      message: "operation `fs.read` is not in the token's allowedOps",
    });
    expect(await reasonOf(token, { op: "fs.stat" })).toBe("op_not_allowed");
  });

  test("an op that restarts the agent also needs the disruptive marker", async () => {
    const args = { op: "agent.restart", args: undefined };
    expect(await call(await signed(body({ allowedOps: ["agent.restart"] })), args)).toEqual({
      denied: "disruptive_not_allowed",
      message: "disruptive grant required",
    });
    expect(
      await reasonOf(await signed(body({ allowedOps: ["agent.restart", "disruptive"] })), args),
    ).toBe("allow");
    expect(
      await reasonOf(await signed(body({ allowedOps: ["shell"] })), { op: "shell", args: {} }),
    ).toBe("allow");
  });

  test("the path jail: outside, inside, and the working directory when cwd is left out", async () => {
    const token = await signed(body({ allowedOps: ["fs.read", "shell"] }));
    expect(await call(token, { args: { path: "/etc" } })).toEqual({
      denied: "path_outside_jail",
      message: "path `/etc` escapes the token pathJail `/srv/work`",
    });
    expect(await reasonOf(token, { args: { path: "/srv/work/new/file" } })).toBe("allow");
    expect(await reasonOf(token, { args: { path: "/srv/workshop" } })).toBe("path_outside_jail");
    expect(await reasonOf(token, { op: "shell", args: {} })).toBe("allow");
    expect(await reasonOf(token, { op: "shell", args: { cwd: "/srv" } })).toBe("path_outside_jail");
    expect(await reasonOf(token, { args: { path: 7 } })).toBe("allow");
  });

  test("a jail that does not exist admits nothing, even an op without a path", async () => {
    const token = await signed(body({ pathJail: "/gone", allowedOps: ["echo"] }));
    expect(await call(token, { op: "echo", args: {} })).toEqual({
      denied: "invalid_path_jail",
      message: "capability token pathJail `/gone` does not exist",
    });
  });

  test("a revoked nonce", async () => {
    revoked.add("acct-1/nonce-r");
    expect(await call(await signed(body({ nonce: "nonce-r" })))).toEqual({
      denied: "revoked",
      message: "revoked",
    });
    expect(await reasonOf(await signed(body({ nonce: "nonce-s" })))).toBe("allow");
  });
});

const constrained = async (constraint: Constraint, value: unknown) =>
  reasonOf(await signed(body({ allowedOps: ["echo"], argConstraints: { v: constraint } })), {
    op: "echo",
    args: { v: value },
  });

describe("argument constraints at their edges", () => {
  test("prefix: strings that start with it", async () => {
    const prefix: Constraint = { kind: "prefix", prefix: "ls" };
    expect(await constrained(prefix, "ls")).toBe("allow");
    expect(await constrained(prefix, "lsof")).toBe("allow");
    expect(await constrained(prefix, "l")).toBe("arg_rejected");
    expect(await constrained(prefix, "xls")).toBe("arg_rejected");
    expect(await constrained(prefix, 1)).toBe("arg_rejected");
  });

  test("range: both bounds inclusive, numbers only", async () => {
    const range: Constraint = { kind: "range", min: 1, max: 2.5 };
    for (const value of [1, 2.5, 2]) expect(await constrained(range, value)).toBe("allow");
    for (const value of [0.999, 2.5000001, "2", null])
      expect(await constrained(range, value)).toBe("arg_rejected");
  });

  test("exact and oneOf compare JSON values, key order aside", async () => {
    expect(await constrained({ kind: "exact", value: { a: 1, b: [2] } }, { b: [2], a: 1 })).toBe(
      "allow",
    );
    expect(await constrained({ kind: "exact", value: { a: 1 } }, { a: 1, b: 2 })).toBe(
      "arg_rejected",
    );
    const oneOf: Constraint = { kind: "oneOf", values: ["a", 1, null] };
    for (const value of ["a", 1, null]) expect(await constrained(oneOf, value)).toBe("allow");
    for (const value of ["b", "1", false])
      expect(await constrained(oneOf, value)).toBe("arg_rejected");
    expect(await constrained({ kind: "any" }, { anything: true })).toBe("allow");
  });

  test("an absent argument is not checked; the first failing one by name is reported", async () => {
    const argConstraints: Record<string, Constraint> = {
      b: { kind: "exact", value: 1 },
      a: { kind: "exact", value: 1 },
    };
    const token = await signed(body({ allowedOps: ["echo"], argConstraints }));
    expect(await reasonOf(token, { op: "echo", args: {} })).toBe("allow");
    expect(await call(token, { op: "echo", args: { a: 2, b: 2 } })).toEqual({
      denied: "arg_rejected",
      message: "argument `a` violates its capability constraint",
    });
  });
});
