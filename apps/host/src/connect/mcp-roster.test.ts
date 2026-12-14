import { afterEach, expect, test } from "bun:test";
import { generateHostIdentity, generateX25519 } from "@doriface/crypto";
import { removeSides } from "../testing/join-harness.ts";
import { exchange, setup } from "../testing/roster-harness.ts";
import { checkedRoster } from "./mcp-roster.ts";

afterEach(removeSides);

test("only a signed roster anchored in the paired machine admits the exact client keys", async () => {
  const { a, c, deps } = setup();
  const run = await exchange(deps, c);
  expect(await run.serving).toBe("resolved");
  const file = a.mesh.read();
  if (!file) throw new Error("no roster");
  const { sign, noise } = c.m.identity;
  const source = { hostId: a.m.identity.hostId, hostKey: a.m.identity.noise.publicKey, relayUrl: "ws://example.test" };
  const identity = { sign, device: noise };
  const read = () => checkedRoster(file.records, file.meshId, identity, source);
  expect(read().map((m) => m.hostId)).toEqual([source.hostId]);
  expect(() => checkedRoster(file.records, file.meshId, { ...identity, device: generateX25519() }, source)).toThrow();
  expect(() =>
    checkedRoster(file.records, file.meshId, { ...identity, sign: generateHostIdentity().sign }, source),
  ).toThrow();
  expect(() => checkedRoster(file.records, file.meshId, identity, { ...source, hostKey: noise.publicKey })).toThrow();
  expect(() => checkedRoster(file.records, "another", identity, source)).toThrow();
  expect(() =>
    checkedRoster(
      file.records.map((r) => ({ ...r, sig: "invalid" })),
      file.meshId,
      identity,
      source,
    ),
  ).toThrow();
});
