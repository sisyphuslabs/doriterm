import { SessionKind } from "@doriface/crypto";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MeteredLink, type RelayLink } from "./usage-link.ts";
import { UsageMeter, type UsagePeer, type UsageTap } from "./usage-meter.ts";
import { UsageStore } from "./usage-store.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function recordingTap() {
  const seen = { received: 0, sent: 0, labels: [] as UsagePeer[], ended: false };
  const tap: UsageTap = {
    received: (bytes) => (seen.received += bytes),
    sent: (bytes) => (seen.sent += bytes),
    label: (peer) => seen.labels.push(peer),
    end: () => (seen.ended = true),
  };
  return { seen, tap };
}

/** A relay link whose readers really leave, as a session's inbox does; `send` settles when `pending` resolves. */
function fakeLink(send: "async" | "sync" = "async") {
  const readers = new Set<(bytes: Uint8Array) => void | Promise<void>>();
  const closes = new Set<(error: Error | undefined) => void>();
  const pending = Promise.withResolvers<void>();
  const link: RelayLink = {
    send: () => (send === "async" ? pending.promise : undefined),
    onData: (listener) => {
      readers.add(listener);
      return () => readers.delete(listener);
    },
    onClose: (listener) => {
      closes.add(listener);
      return () => closes.delete(listener);
    },
    close: () => {
      for (const close of Array.from(closes)) close(undefined);
    },
  };
  const deliver = (length: number): void => {
    for (const reader of Array.from(readers)) void reader(new Uint8Array(length));
  };
  return { link, pending, deliver, readers };
}

function meterTap() {
  const dir = mkdtempSync(join(tmpdir(), "dh-usage-link-"));
  dirs.push(dir);
  const meter = new UsageMeter({ relay: "wss://relay.example", store: new UsageStore(dir, () => {}) });
  return { meter, tap: meter.tap({ peer: "p", kind: "restore" }) };
}

test("a send counts once the link took it, and a chunk with two readers counts once", async () => {
  const { seen, tap } = recordingTap();
  const { link, pending, deliver } = fakeLink();
  const metered = new MeteredLink(link, tap);
  const sent = metered.send(new Uint8Array(30));
  expect(seen.sent).toBe(0);
  pending.resolve();
  await sent;
  expect(seen.sent).toBe(30);
  metered.onData(() => {});
  metered.onData(() => {});
  deliver(12);
  expect(seen.received).toBe(12);
});

test("a reader that leaves and a later reader both count, as a restore request reads its two messages", () => {
  const { seen, tap } = recordingTap();
  const { link, deliver, readers } = fakeLink();
  const metered = new MeteredLink(link, tap);
  const first = metered.onData(() => {});
  deliver(48);
  first();
  expect(readers.size).toBe(0);
  const second = metered.onData(() => {});
  deliver(1040);
  second();
  expect(seen.received).toBe(48 + 1040);
});

test("the first reader leaving while a second stays keeps counting, once per chunk", () => {
  const { seen, tap } = recordingTap();
  const { link, deliver, readers } = fakeLink();
  const metered = new MeteredLink(link, tap);
  const first = metered.onData(() => {});
  const got: number[] = [];
  metered.onData((bytes) => void got.push(bytes.byteLength));
  first();
  deliver(7);
  expect(seen.received).toBe(7);
  expect(got).toEqual([7]);
  expect(readers.size).toBe(1);
});

test("a send whose link took it at once counts at once", () => {
  const { seen, tap } = recordingTap();
  const metered = new MeteredLink(fakeLink("sync").link, tap);
  void metered.send(new Uint8Array(9));
  expect(seen.sent).toBe(9);
});

test("a send closed right after still counts its bytes once the link took them", async () => {
  const { meter, tap } = meterTap();
  const { link, pending } = fakeLink();
  const metered = new MeteredLink(link, tap);
  const sent = metered.send(new Uint8Array(1040));
  metered.close();
  pending.resolve();
  await sent;
  expect(meter.snapshot().recent).toMatchObject([{ peer: "p", kind: "restore", sent: 1040 }]);
});

test("the handshake's peer labels the tap, and the link's close ends it", () => {
  const { seen, tap } = recordingTap();
  const { link } = fakeLink();
  const metered = new MeteredLink(link, tap);
  metered.peerKnown({ kind: SessionKind.Session, remoteStatic: new Uint8Array(32), stream: "mesh" });
  expect(seen.labels).toEqual([{ peer: "A".repeat(43), kind: "mesh" }]);
  link.close();
  expect(seen.ended).toBe(true);
});

test("a metered link forwards availableWindow from its inner link without altering it", () => {
  const { link } = fakeLink();
  const windowed: RelayLink = { ...link, availableWindow: () => 4096 };
  const metered = new MeteredLink(windowed, recordingTap().tap);
  expect(metered.availableWindow()).toBe(4096);
  const plain = new MeteredLink(link, recordingTap().tap);
  expect(plain.availableWindow()).toBeUndefined();
});
