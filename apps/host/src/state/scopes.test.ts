import { afterEach, describe, expect, test } from "bun:test";
import { base64urlEncode, generateX25519 } from "@doriface/crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeviceStore } from "./devices.ts";
import { PairingStore, pendingFromWire, pendingToWire } from "./pairing.ts";
import { scopesOf } from "./scopes.ts";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "dh-scopes-"));
  dirs.push(dir);
  return dir;
};

test("read is always held, and a scope this host does not know is refused", () => {
  expect(scopesOf([])).toEqual(["read"]);
  expect(scopesOf(["mesh", "act"])).toEqual(["read", "act", "mesh"]);
  for (const value of [undefined, "", "all", ["read", "write"], [["act"]], { act: true }])
    expect(() => scopesOf(value)).toThrow("unknown MCP scope");
});

describe("a device paired for MCP", () => {
  const key = generateX25519().publicKey;
  const id = base64urlEncode(key);

  test("keeps its scopes across a restart and through another device's changes", () => {
    const dir = scratch();
    const phone = generateX25519().publicKey;
    new DeviceStore(dir).add(key, "assistant", undefined, ["read", "act"]);
    new DeviceStore(dir).add(phone, "phone");
    const store = new DeviceStore(dir);
    expect([store.scopes(id), store.scopes(base64urlEncode(phone))]).toEqual([["read", "act"], undefined]);
    expect(store.pairedKeys()).toEqual({ keys: new Set([base64urlEncode(phone), id]), mcp: new Set([id]) });
    expect(store.revoke(id)).toHaveLength(1);
    expect(store.list().map((device) => device.name)).toEqual(["phone"]);
  });

  test("is not among the devices a host from before scopes reads", () => {
    const dir = scratch();
    new DeviceStore(dir).add(key, "assistant", undefined, ["read"]);
    expect(JSON.parse(readFileSync(join(dir, "devices.json"), "utf8"))).toMatchObject({ version: 1, devices: [] });
  });

  test("is not read with scopes that are damaged", () => {
    const dir = scratch();
    const device = { clientStaticPub: id, name: "assistant", pairedAt: "2026-12-25T00:00:00.000Z" };
    for (const mcp of [[device], [{ ...device, scopes: ["root"] }], "all"]) {
      writeFileSync(join(dir, "devices.json"), JSON.stringify({ version: 1, devices: [], mcp }));
      expect(() => new DeviceStore(dir).list()).toThrow();
    }
  });
});

test("an offer keeps its scopes in its file, over the control socket and through a new code", () => {
  const store = new PairingStore(scratch());
  const offer = store.offer(undefined, undefined, undefined, undefined, undefined, ["read", "files"]);
  expect(store.read()?.mcp).toEqual(["read", "files"]);
  expect(pendingFromWire(JSON.parse(JSON.stringify(pendingToWire(offer)))).mcp).toEqual(["read", "files"]);
  expect(store.redraw(offer.code)?.mcp).toEqual(["read", "files"]);
  const claim = store.claimLink();
  expect("refused" in claim ? undefined : claim.mcp).toEqual(["read", "files"]);
  expect(store.offer().mcp).toBeUndefined();
});
