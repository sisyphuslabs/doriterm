import { expect, test } from "bun:test";
import { admission, countSessions, type SessionClass } from "./admission.ts";
import { MAX_ACTIVE_SESSIONS } from "./wire/index.ts";

/** The host's admission before #3488, verbatim from `Uplink`'s `answer`: FIFO up to the cap, whoever arrives. */
const before3488 = (active: number): boolean => active < MAX_ACTIVE_SESSIONS;

type Active = { readonly id: number; readonly sessionClass: SessionClass | undefined };
const CLASSES = ["device", "peer", undefined] as const;

/** A seeded generator (mulberry32), so every run walks the same sequences. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

test("below 32 active, any sequence of device, peer and unclassified arrivals and departures is admitted as before", () => {
  let compared = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const random = seeded(seed);
    const active: Active[] = [];
    for (let step = 0; step < 400; step++) {
      if (active.length > 0 && random() < 0.45) {
        active.splice(Math.floor(random() * active.length), 1);
        continue;
      }
      if (active.length >= MAX_ACTIVE_SESSIONS) continue;
      const sessionClass = CLASSES[Math.floor(random() * CLASSES.length)];
      const verdict = admission(sessionClass, active);
      expect({ admitted: verdict.kind === "admit", evicted: verdict.kind === "evict" }).toEqual({
        admitted: before3488(active.length),
        evicted: false,
      });
      compared += 1;
      active.push({ id: step, sessionClass });
    }
  }
  expect(compared).toBeGreaterThan(10_000);
});

const full = (classOf: (index: number) => SessionClass | undefined): Active[] =>
  Array.from({ length: MAX_ACTIVE_SESSIONS }, (_, id) => ({ id, sessionClass: classOf(id) }));

test("at 32 active a device takes the newest mesh line's slot; a peer or an unclassified arrival is refused as before", () => {
  const mixed = full((id) => (id % 3 === 0 ? "device" : id % 3 === 1 ? "peer" : undefined));
  const verdict = admission("device", mixed);
  expect(verdict.kind === "evict" ? verdict.session : undefined).toEqual({ id: 31, sessionClass: "peer" });
  for (const arriving of ["peer", undefined] as const) {
    expect(admission(arriving, mixed)).toEqual({ kind: "refuse" });
    expect(before3488(mixed.length)).toBe(false);
  }
});

test("a device's session is never given up: at 32 devices and unclassified sessions, every arrival is refused", () => {
  const noPeers = full((id) => (id % 2 === 0 ? "device" : undefined));
  for (const arriving of CLASSES) expect(admission(arriving, noPeers)).toEqual({ kind: "refuse" });
});

test("countSessions splits the active sessions by class", () => {
  const active = full((id) => (id < 5 ? "device" : id < 30 ? "peer" : undefined));
  expect(countSessions(active)).toEqual({ devices: 5, peers: 25, other: 2 });
  expect(countSessions([])).toEqual({ devices: 0, peers: 0, other: 0 });
});
