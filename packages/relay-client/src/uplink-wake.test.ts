import { afterAll, afterEach, expect, test } from "bun:test";
import { connectRelayClient } from "./connector.ts";
import { ed25519Signer, generateSigningKey } from "./signer.ts";
import { Uplink, type UplinkState } from "./uplink.ts";
import { WAKE_TICK_MS, type WakeClock } from "./wake-watch.ts";
import { PING, PONG } from "./wire/index.ts";

/**
 * A relay that sends hosts its challenge and then answers each `ping` with `pong` only while `answer` is set: with it
 * unset, the socket behaves as one whose path died while the machine slept (no answer, no close).
 */
let answer = true;
let opens = 0;
let pings = 0;
let onRelay = (): void => undefined;
const relay = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request, server) => (server.upgrade(request) ? undefined : new Response("upgrade", { status: 426 })),
  websocket: {
    open: (ws) => {
      opens += 1;
      ws.send(new Uint8Array(32));
      onRelay();
    },
    message: (ws, message) => {
      if (message === PING) {
        pings += 1;
        if (answer) ws.send(PONG);
      }
      onRelay();
    },
  },
});
afterAll(() => relay.stop(true));

/** Fake time the test moves by hand: `wake` makes the next tick find `sleptMs` gone, `probeTimeout` ends the probe. */
class HandClock implements WakeClock {
  #wall = 0;
  #mono = 0;
  #tick: (() => void) | undefined;
  #probe: (() => void) | undefined;

  wall = (): number => this.#wall;
  mono = (): number => this.#mono;

  every(_ms: number, tick: () => void): () => void {
    this.#tick = tick;
    return () => (this.#tick = undefined);
  }

  after(_ms: number, fire: () => void): () => void {
    this.#probe = fire;
    return () => (this.#probe = undefined);
  }

  wake(sleptMs: number, clocks: { readonly mono: boolean }): void {
    this.#wall += WAKE_TICK_MS + sleptMs;
    this.#mono += WAKE_TICK_MS + (clocks.mono ? sleptMs : 0);
    this.#tick?.();
  }

  probeTimeout(): void {
    const probe = this.#probe;
    this.#probe = undefined;
    probe?.();
  }
}

let uplink: Uplink | undefined;
afterEach(() => {
  uplink?.stop();
  uplink = undefined;
  answer = true;
  opens = 0;
  pings = 0;
  onRelay = () => undefined;
});

const relayReaches = (done: () => boolean): Promise<void> => {
  const reached = Promise.withResolvers<void>();
  onRelay = () => (done() ? reached.resolve() : undefined);
  onRelay();
  return reached.promise;
};

/** Resolves once the uplink's socket has taken the relay's next `pong`, every listener on it included. */
function pongs(): { readonly createSocket: (url: string) => WebSocket; readonly next: () => Promise<void> } {
  let heard = Promise.withResolvers<void>();
  return {
    createSocket: (url) => {
      const ws = new WebSocket(url);
      ws.addEventListener("message", (event) => {
        if (event.data !== PONG) return;
        heard.resolve();
        heard = Promise.withResolvers<void>();
      });
      return ws;
    },
    next: () => heard.promise,
  };
}

async function start(clock: WakeClock, createSocket?: (url: string) => WebSocket): Promise<UplinkState[]> {
  const states: UplinkState[] = [];
  uplink = await Uplink.start({
    relayUrl: `http://127.0.0.1:${relay.port}`,
    signer: ed25519Signer(generateSigningKey()),
    onSession: () => undefined,
    pingIntervalMs: 3_600_000,
    wakeClock: clock,
    onState: (state) => void states.push(state),
    ...(createSocket === undefined ? {} : { createSocket }),
  });
  await relayReaches(() => states.some((state) => state.state === "answered"));
  return states;
}

test("an uplink that wakes past the relay's 90 s reap redials at once, without a ping", async () => {
  const clock = new HandClock();
  const states = await start(clock);
  clock.wake(120_000, { mono: true });
  await relayReaches(() => opens >= 2);
  expect(pings).toBe(0);
  expect(states.find((state) => state.state === "waiting")).toMatchObject({
    code: 4408,
    reason: "slept 120 s, past the relay's 90 s reap",
  });
});

test("an uplink whose wake ping goes unanswered redials when the 3 s probe ends", async () => {
  const clock = new HandClock();
  const states = await start(clock);
  answer = false;
  clock.wake(15_000, { mono: true });
  await relayReaches(() => pings >= 1);
  clock.probeTimeout();
  await relayReaches(() => opens >= 2);
  expect(states.find((state) => state.state === "waiting")).toMatchObject({
    code: 4408,
    reason: "no answer from the relay within 3 s of waking",
  });
});

test("a wall-clock change sends one ping and keeps the uplink the relay answers", async () => {
  const clock = new HandClock();
  const answered = pongs();
  const states = await start(clock, answered.createSocket);
  const pong = answered.next();
  clock.wake(3_600_000, { mono: false });
  await pong;
  clock.probeTimeout();
  expect(pings).toBe(1);
  expect(opens).toBe(1);
  expect(states.filter((state) => state.state === "waiting")).toEqual([]);
});

test("a client link to another machine, given a wake clock, drops when its wake ping goes unanswered", async () => {
  const clock = new HandClock();
  const link = await connectRelayClient({
    relayUrl: `http://127.0.0.1:${relay.port}`,
    hostId: "a".repeat(26),
    pingIntervalMs: 3_600_000,
    wakeClock: clock,
  });
  const closed = Promise.withResolvers<Error | undefined>();
  link.onClose((error) => closed.resolve(error));
  answer = false;
  clock.wake(15_000, { mono: true });
  await relayReaches(() => pings >= 1);
  clock.probeTimeout();
  expect(await closed.promise).toMatchObject({ code: 4408 });
  expect(link.closeCode).toBe(4408);
});
