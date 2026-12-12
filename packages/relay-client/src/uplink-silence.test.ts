import { afterAll, afterEach, expect, test } from "bun:test";
import { ed25519Signer, generateSigningKey } from "./signer.ts";
import { Uplink, type UplinkState } from "./uplink.ts";

/**
 * A relay that sends its challenge and then, as a socket whose path died without a FIN or RST (#2378), stays silent:
 * no `pong`, no close. With `answer`, it answers each `ping` with `pong`, as the real relay does.
 */
let answer = false;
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
      if (message !== "ping") return;
      pings += 1;
      if (answer) ws.send("pong");
      onRelay();
    },
  },
});
afterAll(() => relay.stop(true));

let uplink: Uplink | undefined;
afterEach(() => {
  uplink?.stop();
  uplink = undefined;
  answer = false;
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

async function start(): Promise<UplinkState[]> {
  const states: UplinkState[] = [];
  uplink = await Uplink.start({
    relayUrl: `http://127.0.0.1:${relay.port}`,
    signer: ed25519Signer(generateSigningKey()),
    onSession: () => undefined,
    pingIntervalMs: 50,
    silenceMs: 300,
    onState: (state) => void states.push(state),
  });
  return states;
}

test("an uplink that hears nothing back, not even a pong, drops the socket and redials (#2378)", async () => {
  const states = await start();
  await relayReaches(() => opens >= 2);
  expect(states.find((state) => state.state === "waiting")).toMatchObject({
    code: 4408,
    reason: "no answer from the relay for 1 s",
  });
});

test("an uplink whose pings are answered stays up past the silence bound", async () => {
  answer = true;
  const states = await start();
  // Ten answered pings span 500 ms, past the 300 ms bound.
  await relayReaches(() => pings >= 10);
  expect(opens).toBe(1);
  expect(states.filter((state) => state.state === "waiting")).toEqual([]);
});
