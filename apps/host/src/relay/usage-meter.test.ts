import { SessionKind } from "@doriface/crypto";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dayOf, peerOfSession, UsageMeter } from "./usage-meter.ts";
import { UsageStore } from "./usage-store.ts";

const RELAY = "https://relay.example";
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** A local midnight, so day boundaries in the tests are the meter's own. */
const START = new Date(2026, 11, 1).getTime();

let stateDir: string;
let now: number;
let lines: string[];

const meterAt = (): UsageMeter =>
  new UsageMeter({ relay: RELAY, store: new UsageStore(stateDir, (line) => lines.push(line)), now: () => now });

beforeEach(() => {
  stateDir = mkdtempSync(join(tmpdir(), "dh-usage-"));
  now = START + 10 * 60 * MINUTE;
  lines = [];
});

afterEach(() => rmSync(stateDir, { recursive: true, force: true }));

describe("the relay usage meter", () => {
  test("counts a session's bytes both ways under the peer and stream its handshake named, earlier bytes included", () => {
    const meter = meterAt();
    const tap = meter.tap();
    tap.received(100);
    tap.sent(40);
    tap.label({ peer: "phone-key", kind: "hc" });
    tap.received(1);
    tap.sent(2);
    expect(meter.snapshot().recent).toEqual([
      { peer: "phone-key", name: null, kind: "hc", relay: RELAY, received: 101, sent: 42 },
    ]);
  });

  test("a session that ends unlabelled counts as a handshake from an unknown peer", () => {
    const meter = meterAt();
    const tap = meter.tap();
    tap.received(7);
    tap.end();
    tap.label({ peer: "late", kind: "hc" });
    expect(meter.snapshot().recent).toEqual([
      { peer: "unknown", name: null, kind: "handshake", relay: RELAY, received: 7, sent: 0 },
    ]);
  });

  test("bytes a session sent before it ended, counted once the link took them, are not dropped", () => {
    const meter = meterAt();
    const named = meter.tap({ peer: "phone-key", kind: "hc" });
    named.end();
    named.sent(30);
    const unnamed = meter.tap();
    unnamed.end();
    unnamed.sent(4);
    expect(meter.snapshot().recent).toEqual([
      { peer: "phone-key", name: null, kind: "hc", relay: RELAY, received: 0, sent: 30 },
      { peer: "unknown", name: null, kind: "handshake", relay: RELAY, received: 0, sent: 4 },
    ]);
  });

  test("names each peer through the resolver at read time and sorts the biggest rows first", () => {
    const meter = meterAt();
    meter.tap({ peer: "a", kind: "push" }).sent(10);
    meter.tap({ peer: "b", kind: "mesh" }).received(500);
    const names = new Map([["b", "studio Mac"]]);
    expect(meter.snapshot((peer) => names.get(peer)).recent.map((row) => [row.name, row.kind])).toEqual([
      ["studio Mac", "mesh"],
      [null, "push"],
    ]);
  });

  test("keeps 15-minute quarters for the last 24 hours only, while the day totals keep everything", () => {
    const meter = meterAt();
    const tap = meter.tap({ peer: "a", kind: "hc" });
    tap.received(1);
    now += 20 * MINUTE;
    tap.received(2);
    expect(meter.snapshot().quarters.map((quarter) => quarter.received)).toEqual([1, 2]);
    now += DAY - 10 * MINUTE;
    tap.sent(4);
    const later = meter.snapshot();
    expect(later.quarters.map((quarter) => [quarter.received, quarter.sent])).toEqual([
      [2, 0],
      [0, 4],
    ]);
    expect(later.recent[0]).toMatchObject({ received: 2, sent: 4 });
    expect(later.days).toEqual([
      { day: dayOf(START), received: 3, sent: 0 },
      { day: dayOf(START + DAY), received: 0, sent: 4 },
    ]);
  });

  test("starts each quarter on a 15-minute boundary", () => {
    const meter = meterAt();
    now = START + 7 * MINUTE;
    meter.tap({ peer: "a", kind: "hc" }).sent(1);
    expect(meter.snapshot().quarters[0]?.at).toBe(new Date(START).toISOString());
  });

  test("a flush keeps the day totals in the state dir for the next start, and only the last 35 days", () => {
    const meter = meterAt();
    for (let day = 0; day < 40; day += 1) {
      now = START + day * DAY;
      meter.tap({ peer: "a", kind: "hc" }).received(day + 1);
    }
    meter.flush();
    const next = meterAt();
    const days = next.snapshot().days;
    expect(days).toHaveLength(35);
    expect(days[0]).toEqual({ day: dayOf(START + 5 * DAY), received: 6, sent: 0 });
    expect(days.at(-1)).toEqual({ day: dayOf(START + 39 * DAY), received: 40, sent: 0 });
    expect(next.snapshot().since).toBe(new Date(START + 5 * DAY).toISOString());
  });

  test("maps a session's kind and stream to what it is for", () => {
    const key = new Uint8Array(32).fill(1);
    const of = (kind: SessionKind, stream?: "mesh" | "push" | "restore-owner") =>
      peerOfSession({ kind, remoteStatic: key, stream }).kind;
    expect(of(SessionKind.Session)).toBe("hc");
    expect(of(SessionKind.Session, "mesh")).toBe("mesh");
    expect(of(SessionKind.Session, "push")).toBe("push");
    expect(of(SessionKind.Session, "restore-owner")).toBe("restore");
    expect(of(SessionKind.PairLink)).toBe("pairing");
    expect(peerOfSession({ kind: SessionKind.Session, remoteStatic: key, stream: undefined }).peer).toBe(
      Buffer.from(key).toString("base64url"),
    );
  });
});
