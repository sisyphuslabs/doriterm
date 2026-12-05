import { afterAll, expect, test } from "bun:test";
import { WAKE_TICK_MS, type WakeClock } from "@doriface/relay-client";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HostSync } from "./host-sync.ts";
import { FakeClock, seededRandom } from "./testing/fake-clock.ts";
import { meshOf, peer, storeOf } from "./testing/mesh-peers.ts";

/**
 * A relay whose member sockets open and then go silent, as one whose path died while this machine slept: it answers
 * nothing, not even `ping`, and closes nothing on its own. It records the pings it got and each close code.
 */
const pings: string[] = [];
const closes: number[] = [];
let onRelay = (): void => undefined;
const relay = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request, server) => (server.upgrade(request) ? undefined : new Response("upgrade", { status: 426 })),
  websocket: {
    message: (_ws, message) => {
      if (message === "ping") pings.push(message);
      onRelay();
    },
    close: (_ws, code) => {
      closes.push(code);
      onRelay();
    },
  },
});
afterAll(() => relay.stop(true));

const relayReaches = (done: () => boolean): Promise<void> => {
  const reached = Promise.withResolvers<void>();
  onRelay = () => (done() ? reached.resolve() : undefined);
  onRelay();
  return reached.promise;
};

/** Fake wake time moved by hand: `wake` makes the next tick find `sleptMs` gone, `probeTimeout` ends the probe. */
class HandClock implements WakeClock {
  #mono = 0;
  readonly #ticks = new Set<() => void>();
  readonly #probes = new Set<() => void>();

  wall = (): number => this.#mono;
  mono = (): number => this.#mono;

  every(_ms: number, tick: () => void): () => void {
    this.#ticks.add(tick);
    return () => void this.#ticks.delete(tick);
  }

  after(_ms: number, fire: () => void): () => void {
    this.#probes.add(fire);
    return () => void this.#probes.delete(fire);
  }

  get watching(): number {
    return this.#ticks.size;
  }

  wake(sleptMs: number): void {
    this.#mono += WAKE_TICK_MS + sleptMs;
    for (const tick of [...this.#ticks]) tick();
  }

  probeTimeout(): void {
    const probes = [...this.#probes];
    this.#probes.clear();
    for (const probe of probes) probe();
  }
}

test("a member dial through the relay is wake-watched: an unanswered wake ping drops it with 4408 (#3485)", async () => {
  const [a, b] = [peer("a"), peer("b")];
  const clock = new FakeClock();
  const wake = new HandClock();
  const opened = Promise.withResolvers<void>();
  const sync = new HostSync({
    identity: b.machine.identity,
    mesh: storeOf(b, meshOf([a, b]).records),
    relay: {
      url: `http://127.0.0.1:${relay.port}`,
      createSocket: (url) => {
        const ws = new WebSocket(url);
        ws.addEventListener("open", () => opened.resolve(), { once: true });
        return ws;
      },
      wakeClock: wake,
    },
    hc: { hc: "hc-not-installed" },
    stateDir: mkdtempSync(join(tmpdir(), "dh-host-sync-wake-")),
    program: "/opt/doriface-host",
    openFrom: () => false,
    closeRevoked: () => undefined,
    log: () => undefined,
    clock,
    random: seededRandom(41),
  });
  try {
    sync.changed();
    await clock.advance(1);
    await opened.promise;
    expect(wake.watching).toBeGreaterThan(0);
    wake.wake(15_000);
    await relayReaches(() => pings.length >= 1);
    wake.probeTimeout();
    await relayReaches(() => closes.includes(4408));
  } finally {
    await sync.stop();
  }
});
