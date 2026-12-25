import { fingerprintOf, generateX25519 } from "@doriface/crypto";
import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEVICES_FILE, DeviceStore } from "./devices.ts";
import { NOTICE_MS } from "./join-log.ts";

const scratch = (): string => mkdtempSync(join(tmpdir(), "dh-recent-"));

test("a pairing stays on record for 7 days, though its device is disconnected at once or pairs again", () => {
  const dir = scratch();
  const store = new DeviceStore(dir);
  const now = new Date();
  const { publicKey } = generateX25519();
  const phone = store.add(publicKey, "phone", now);
  expect(store.revoke(phone.clientStaticPub)).toHaveLength(1);
  store.add(publicKey, "claude", now, ["read"]);
  const seen = store.recent(now);
  const fingerprint = fingerprintOf(publicKey);
  expect(seen).toMatchObject([
    { kind: "device", name: "phone", fingerprint, pairedAt: now.toISOString() },
    { kind: "agent", name: "claude", fingerprint, pairedAt: now.toISOString() },
  ]);
  expect(new Set(seen.map(({ id }) => id)).size).toBe(2);
  expect(store.recent(new Date(now.getTime() + NOTICE_MS - 1))).toEqual(seen);
  expect(store.recent(new Date(now.getTime() + NOTICE_MS))).toEqual([]);
});

test("a host that updates names no device it had before, and a damaged entry hides no other", () => {
  const dir = scratch();
  const store = new DeviceStore(dir);
  store.add(generateX25519().publicKey, "phone");
  const path = join(dir, DEVICES_FILE);
  const { recent, ...before } = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, JSON.stringify(before), { mode: 0o600 });
  expect([store.list().length, store.recent(new Date())]).toEqual([1, []]);
  writeFileSync(path, JSON.stringify({ ...before, recent: [{ id: 7 }, null, ...recent] }), { mode: 0o600 });
  expect(store.recent(new Date()).map(({ name }) => name)).toEqual(["phone"]);
});
