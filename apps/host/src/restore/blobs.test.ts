import { expect, test } from "bun:test";
import { base64urlEncode } from "@doriface/crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const key = (fill: number): string => base64urlEncode(new Uint8Array(32).fill(fill));
const owner = { devicePub: key(1), signPub: key(2) };
const stranger = { devicePub: key(3), signPub: key(4) };
const envelope = { lookup: key(5), epoch: 42, version: 7, blob: new Uint8Array(4096).fill(23) };
const day = 24 * 60 * 60 * 1000;
const id = (i: number): string => base64urlEncode(new Uint8Array(32).map((_, at) => (at < 4 ? i >> (8 * at) : 0)));

test("H2/M5: latest-version owner-bound writes and removals survive a holder restart", async () => {
  const { RestoreBlobs } = await import("./blobs.ts");
  const root = mkdtempSync(join(tmpdir(), "restore-blob-"));
  try {
    const store = new RestoreBlobs(root);
    expect(store.put(owner, envelope, 100)).toBe(true);
    expect(store.put(stranger, envelope, 101)).toBe(false);
    expect(store.put(owner, { ...envelope, version: 6 }, 101)).toBe(false);
    expect(store.put(owner, { ...envelope, blob: new Uint8Array(65_537) }, 101)).toBe(false);
    const next = { ...envelope, version: 8, lookup: key(6) };
    expect(store.put(owner, next, 101)).toBe(true);
    expect(store.get(envelope.lookup, 102)).toBeUndefined();
    const reopened = new RestoreBlobs(root);
    expect(reopened.get(next.lookup, 102)).toMatchObject(next);
    expect(reopened.remove(stranger, 103)).toBe(false);
    expect(reopened.remove(owner, 103)).toBe(true);
    expect(reopened.get(next.lookup, 104)).toBeUndefined();
    expect(new RestoreBlobs(root).get(next.lookup, 104)).toBeUndefined();
    expect(store.put(owner, { ...envelope, blob: new Uint8Array(65_536) }, 105)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an attempt's cleanup removes only its own envelope, never a newer or same-version one another tab wrote", async () => {
  const { RestoreBlobs } = await import("./blobs.ts");
  const root = mkdtempSync(join(tmpdir(), "restore-blob-"));
  try {
    const store = new RestoreBlobs(root);
    expect(store.put(owner, envelope, 100)).toBe(true);
    const newer = { ...envelope, version: 8, lookup: key(6) };
    expect(store.put(owner, newer, 101)).toBe(true);
    store.remove(owner, 102, envelope);
    expect(new RestoreBlobs(root).get(newer.lookup, 103)).toMatchObject(newer);
    // Same version, another attempt's lookup: not this envelope.
    store.remove(owner, 103, { version: newer.version, lookup: envelope.lookup });
    expect(new RestoreBlobs(root).get(newer.lookup, 103)).toMatchObject(newer);
    store.remove(owner, 104, newer);
    expect(new RestoreBlobs(root).get(newer.lookup, 105)).toBeUndefined();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("H3/L4/S7: owner sessions renew expiry and the verified view prunes both holders after revocation", async () => {
  const { RestoreBlobs } = await import("./blobs.ts");
  const dirs = Array.from({ length: 2 }, () => mkdtempSync(join(tmpdir(), "restore-blob-")));
  try {
    const strangers = { ...envelope, lookup: key(8) };
    for (const dir of dirs) {
      const store = new RestoreBlobs(dir);
      expect(store.put(owner, envelope, 100)).toBe(true);
      expect(store.put(stranger, strangers, 100)).toBe(true);
      store.touch(stranger, 100 + 88 * day);
      store.touch(owner, 100 + 89 * day);
      expect(store.get(envelope.lookup, 100 + 90 * day)?.updatedAt).toBe(100 + 89 * day);
      expect(store.get(strangers.lookup, 100 + 90 * day)?.updatedAt).toBe(100 + 88 * day);
      store.prune((row) => row.signPub !== owner.signPub, 100 + 90 * day);
      expect(store.get(envelope.lookup, 100 + 90 * day)).toBeUndefined();
      expect(store.get(strangers.lookup, 100 + 90 * day)).toBeDefined();
      store.prune(() => false, 100 + 90 * day);
      expect(store.get(strangers.lookup, 100 + 90 * day)).toBeUndefined();
      store.put(owner, envelope, 100);
      expect(store.get(envelope.lookup, 100 + 90 * day)).toBeUndefined();
    }
  } finally {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  }
});

test("S5: the same holder limits active lookup ids and all anonymous requests without retaining identifying logs", async () => {
  const { RestoreBudget } = await import("./budget.ts");
  const budget = new RestoreBudget();
  for (let minute = 0; minute < 6; minute += 1) {
    const now = minute * 60_000;
    for (let attempt = 0; attempt < 5; attempt += 1) expect(budget.lookup(key(7), now)).toBe(true);
    expect(budget.lookup(key(7), now)).toBe(false);
  }
  expect(budget.lookup(key(7), 60 * 60_000)).toBe(false);
  expect(budget.lookup(key(7), day)).toBe(true);
  expect(Array.from({ length: 121 }, () => budget.handshake(day)).filter(Boolean)).toHaveLength(120);
});

test("S5: the active lookup ids stay at 4,096, and a full table evicts the stalest instead of refusing new restores", async () => {
  const { RestoreBudget } = await import("./budget.ts");
  const budget = new RestoreBudget();
  for (let i = 0; i < 6; i += 1) expect(budget.lookup(key(7), 0)).toBe(i < 5);
  for (let i = 1; i < 4_096; i += 1) expect(budget.lookup(id(i), 1)).toBe(true);
  expect(budget.size).toBe(4_096);
  // A fresh lookup is still served once 4,096 others are active, and the table does not grow.
  expect(budget.lookup(id(5_000), 2)).toBe(true);
  expect(budget.size).toBe(4_096);
  // The busiest id was the stalest, so it was evicted; an id still in the table keeps its own limit.
  for (let i = 0; i < 4; i += 1) expect(budget.lookup(id(5_000), 3)).toBe(true);
  expect(budget.lookup(id(5_000), 3)).toBe(false);
});
