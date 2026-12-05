import { SessionKind } from "@doriface/crypto";
import { expect, test } from "bun:test";
import { MeteredLink, type RelayLink } from "./usage-link.ts";
import type { UsagePeer, UsageTap } from "./usage-meter.ts";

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

function fakeLink() {
  const data: ((bytes: Uint8Array) => void | Promise<void>)[] = [];
  const closes: ((error: Error | undefined) => void)[] = [];
  const pending = Promise.withResolvers<void>();
  const link: RelayLink = {
    send: () => pending.promise,
    onData: (listener) => (data.push(listener), () => {}),
    onClose: (listener) => (closes.push(listener), () => {}),
    close: () => {},
  };
  return { link, pending, deliver: (bytes: Uint8Array) => data.forEach((listener) => listener(bytes)), closes };
}

test("a send counts once the link took it, and a chunk counts once however many read it", async () => {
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
  deliver(new Uint8Array(12));
  expect(seen.received).toBe(12);
});

test("the handshake's peer labels the tap, and the link's close ends it", () => {
  const { seen, tap } = recordingTap();
  const { link, closes } = fakeLink();
  const metered = new MeteredLink(link, tap);
  metered.peerKnown({ kind: SessionKind.Session, remoteStatic: new Uint8Array(32), stream: "mesh" });
  expect(seen.labels).toEqual([{ peer: "A".repeat(43), kind: "mesh" }]);
  for (const close of closes) close(undefined);
  expect(seen.ended).toBe(true);
});
