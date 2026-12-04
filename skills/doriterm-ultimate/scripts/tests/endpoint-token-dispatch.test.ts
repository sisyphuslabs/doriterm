import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openIssuer } from "../endpoint/tokens/issuer.ts";
import { WIRE_VERSION } from "../src/bunshin/wire.ts";
import { invokeRequest, line, MACHINE, rig, table } from "./support/endpoint-rig.ts";
import { scratchDir } from "./support/scratch.ts";

const TTL = 60_000;

const served = () => {
  const ran: string[] = [];
  const parts = rig(
    table({
      "fs.read": async (args) => {
        ran.push("fs.read");
        return { read: args };
      },
      "fs.write": async () => {
        ran.push("fs.write");
        return { written: true };
      },
    }),
  );
  const jail = scratchDir();
  mkdirSync(join(jail, "inner"));
  writeFileSync(join(jail, "inner", "a.txt"), "a");
  const mint = async (input: Record<string, unknown>, capabilityToken?: string) =>
    (
      await parts.dispatch(
        line({
          kind: "token.mint",
          wire: WIRE_VERSION,
          input: { machineId: MACHINE, pathJail: jail, ttlMs: TTL, ...input },
          ...(capabilityToken === undefined ? {} : { capabilityToken }),
        }),
      )
    ).reply;
  const tokenFor = async (input: Record<string, unknown>): Promise<string> => {
    const reply = await mint(input);
    if (!reply.ok || reply.kind !== "token.mint") throw new Error(JSON.stringify(reply));
    return reply.token;
  };
  return { parts, ran, jail, mint, tokenFor };
};

const call = async (
  rigged: ReturnType<typeof served>,
  shape: Parameters<typeof invokeRequest>[0],
) => {
  const request = invokeRequest(shape);
  const { reply } = await rigged.parts.dispatch(line(request));
  return { request, reply };
};

const reasonOf = (reply: unknown): unknown =>
  typeof reply === "object" && reply !== null && "error" in reply ? reply.error : reply;

describe("the endpoint enforces a token before the ledger", () => {
  test("a read inside the jail runs and settles", async () => {
    const rigged = served();
    const capabilityToken = await rigged.tokenFor({ allowedOps: ["fs.read"] });
    const path = join(rigged.jail, "inner", "a.txt");
    const { reply } = await call(rigged, {
      op: "fs.read",
      args: { path },
      effect: "read",
      capabilityToken,
      waitMs: 1000,
    });
    expect(reply).toMatchObject({
      ok: true,
      outcome: { state: "terminal", settled: { ok: true, result: { read: { path } } } },
    });
    expect(rigged.ran).toEqual(["fs.read"]);
  });

  test("a path outside the jail is capability_denied and leaves no row", async () => {
    const rigged = served();
    const capabilityToken = await rigged.tokenFor({ allowedOps: ["fs.read"] });
    const { request, reply } = await call(rigged, {
      op: "fs.read",
      args: { path: scratchDir() },
      effect: "read",
      capabilityToken,
    });
    expect(reasonOf(reply)).toMatchObject({
      code: "capability_denied",
      name: "HubTransportError",
      message: expect.stringContaining("escapes the token pathJail"),
      data: { code: "path_outside_jail" },
    });
    expect(rigged.parts.store.requestRow(request.requestId)).toBeUndefined();
    expect(rigged.parts.store.op(request.requestId)).toBeUndefined();
    expect(rigged.ran).toEqual([]);
  });

  test("a write with a read-only token is op_not_allowed and nothing runs", async () => {
    const rigged = served();
    const capabilityToken = await rigged.tokenFor({ allowedOps: ["fs.read"] });
    const { request, reply } = await call(rigged, {
      op: "fs.write",
      args: { path: join(rigged.jail, "inner", "a.txt"), bytes: "Yg==" },
      capabilityToken,
    });
    expect(reasonOf(reply)).toMatchObject({ data: { code: "op_not_allowed" } });
    expect(rigged.parts.store.op(request.opId)).toBeUndefined();
    expect(rigged.ran).toEqual([]);
  });

  test("a token is good one ms before its expiry and expired at it", async () => {
    const rigged = served();
    const capabilityToken = await rigged.tokenFor({ allowedOps: ["fs.read"] });
    const args = { path: join(rigged.jail, "inner", "a.txt") };
    rigged.parts.time.advance(TTL - 1);
    const before = await call(rigged, { op: "fs.read", args, effect: "read", capabilityToken });
    expect(before.reply.ok).toBe(true);
    rigged.parts.time.advance(1);
    const at = await call(rigged, { op: "fs.read", args, effect: "read", capabilityToken });
    expect(reasonOf(at.reply)).toMatchObject({ data: { code: "expired" } });
  });

  test("another machine's token and a tampered token are refused", async () => {
    const rigged = served();
    const issuer = await openIssuer({ state: rigged.parts.paths.state, machineId: "m2" });
    const other = await issuer.mint(
      { machineId: "m2", allowedOps: ["fs.read"], pathJail: rigged.jail },
      rigged.parts.time.clock.now(),
    );
    const args = { path: join(rigged.jail, "inner", "a.txt") };
    const foreign = await call(rigged, {
      op: "fs.read",
      args,
      effect: "read",
      capabilityToken: other.token,
    });
    expect(reasonOf(foreign.reply)).toMatchObject({ data: { code: "machine_mismatch" } });
    const own = await rigged.tokenFor({ allowedOps: ["fs.read"] });
    const tampered = own.replace('"allowedOps":["fs.read"]', '"allowedOps":["fs.write"]');
    expect(tampered).not.toBe(own);
    const forged = await call(rigged, {
      op: "fs.write",
      args,
      capabilityToken: tampered,
    });
    expect(reasonOf(forged.reply)).toMatchObject({ data: { code: "bad_signature" } });
    expect(rigged.ran).toEqual([]);
  });

  test("agent.restart is checked too: a token without it schedules nothing", async () => {
    const rigged = served();
    const capabilityToken = await rigged.tokenFor({ allowedOps: ["fs.read"] });
    const { reply } = await call(rigged, { op: "agent.restart", args: {}, capabilityToken });
    expect(reasonOf(reply)).toMatchObject({ data: { code: "op_not_allowed" } });
    expect(rigged.parts.restart.pending()).toBe(false);
  });

  test("a call without a token keeps the owner's authority", async () => {
    const rigged = served();
    const { reply } = await call(rigged, { op: "fs.write", args: { path: "/anywhere" } });
    expect(reply.ok).toBe(true);
    expect(rigged.ran).toEqual(["fs.write"]);
  });
});

describe("minting on the endpoint", () => {
  test("the machine mints for itself, bound to its own id, with the mint bounds", async () => {
    const rigged = served();
    const minted = await rigged.mint({ allowedOps: ["fs.read"] });
    expect(minted).toMatchObject({
      ok: true,
      kind: "token.mint",
      expiry: rigged.parts.time.clock.now() + TTL,
    });
    const elsewhere = await rigged.mint({ machineId: "m2", allowedOps: ["fs.read"] });
    expect(reasonOf(elsewhere)).toMatchObject({
      code: "invalid_request",
      name: "CapabilityMintRequestError",
      data: { field: "machineId" },
    });
    const tooLong = await rigged.mint({ allowedOps: ["fs.read"], ttlMs: 86_400_001 });
    expect(reasonOf(tooLong)).toMatchObject({ code: "invalid_request", data: { field: "ttlMs" } });
  });

  test("a mint request that carries a token is refused", async () => {
    const rigged = served();
    const token = await rigged.tokenFor({ allowedOps: ["fs.read"] });
    const refused = await rigged.mint({ allowedOps: ["fs.read"] }, token);
    expect(reasonOf(refused)).toMatchObject({ code: "capability_denied" });
  });
});
