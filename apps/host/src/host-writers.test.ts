import { describe, expect, test } from "bun:test";
import { coreWriters, deviceOfferOpen, stopWriter, waitsForOwner } from "./host-writers.ts";
import { PairingStore } from "./state/pairing.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HC_STOP_GRACE_MS } from "./mesh/hc-machines.ts";

/** Timers that fire only when the test moves time on. */
function virtualClock() {
  let now = 0;
  const timers = new Set<{ readonly at: number; readonly run: () => void }>();
  return {
    after(ms: number, run: () => void) {
      const timer = { at: now + ms, run };
      timers.add(timer);
      return () => timers.delete(timer);
    },
    advance(ms: number) {
      now += ms;
      for (const timer of timers) {
        if (timer.at > now) continue;
        timers.delete(timer);
        timer.run();
      }
    },
    pending: () => timers.size,
  };
}

/** A writer whose child ignores a closed stdin: its stop settles only once it is killed (#441). */
function heldWriter() {
  const exited = Promise.withResolvers<void>();
  const kills: number[] = [];
  return {
    stop: () => exited.promise,
    kill() {
      kills.push(4242);
      exited.resolve();
      return [4242];
    },
    kills,
  };
}

describe("stopWriter (#441)", () => {
  test("a child that does not exit on close is killed once the grace has passed, and not before", async () => {
    const clock = virtualClock();
    const writer = heldWriter();
    let stopped = false;
    const stopping = (async () => {
      await stopWriter(writer, clock);
      stopped = true;
    })();
    clock.advance(HC_STOP_GRACE_MS - 1);
    await Promise.resolve();
    expect([writer.kills, stopped]).toEqual([[], false]);
    clock.advance(1);
    await stopping;
    expect([writer.kills, stopped, clock.pending()]).toEqual([[4242], true, 0]);
  });

  test("a child that exits on close is never killed, and its grace is cancelled", async () => {
    const clock = virtualClock();
    let killed = false;
    await stopWriter(
      {
        stop: () => Promise.resolve(),
        kill: () => {
          killed = true;
          return [];
        },
      },
      clock,
    );
    expect([killed, clock.pending()]).toEqual([false, 0]);
  });
});

test("a client that arrives once the host is stopping starts no writer", async () => {
  const logs: string[] = [];
  const writers = coreWriters({
    core: { hc: "hc-that-is-never-run" },
    options: { listen: { hostname: "127.0.0.1", port: 0 }, token: "", hc: "", log: (line) => logs.push(line) },
    e2ee: undefined,
    meshStatus: undefined,
    refreshMeshLines: () => Promise.resolve(),
    uplinkStatus: () => undefined,
    started: () => undefined,
  });
  await writers.stopMeshDoc();
  writers.start();
  await writers.hostInfoSettled();
  expect(logs).toEqual([]);
});

/** A pending offer as the host's pairing store writes it. */
function offerIn(mesh: boolean, at: number) {
  const dir = mkdtempSync(join(tmpdir(), "dh-writers-offer-"));
  try {
    return new PairingStore(dir).offer(at, mesh);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("a client's own invite request and an open device offer (#3520)", () => {
  test("a live device offer is not replaced by a client's own invite request", () => {
    const now = Date.now();
    expect(deviceOfferOpen(offerIn(false, now), now + 1_000)).toBe(true);
  });

  test("a mesh offer, an expired device offer or no offer leaves the request to open its invite", () => {
    const now = Date.now();
    expect(deviceOfferOpen(offerIn(true, now), now + 1_000)).toBe(false);
    const device = offerIn(false, now);
    expect(deviceOfferOpen(device, device.expiresAt)).toBe(false);
    expect(deviceOfferOpen(undefined, now)).toBe(false);
  });

  test("a device, an assistant or a machine that waits for the owner stays; the app's own attempt before does not count", () => {
    expect((["device", "agent", "machine", "client"] as const).map((kind) => waitsForOwner([{ kind }]))).toEqual([
      true,
      true,
      true,
      false,
    ]);
    expect(waitsForOwner([])).toBe(false);
  });
});
