import { afterAll, afterEach, expect, test } from "bun:test";
import { ed25519Signer, generateSigningKey } from "./signer.ts";
import { Uplink, type UplinkState } from "./uplink.ts";

/** A relay that takes the first connection and never answers its upgrade, as a path that stalls does; the next ones open. */
let dials = 0;
const secondDial = Promise.withResolvers<void>();
const relay = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request, server) => {
    dials += 1;
    if (dials === 1) return new Promise<Response>(() => undefined);
    return server.upgrade(request) ? undefined : new Response("upgrade", { status: 426 });
  },
  websocket: {
    open: (ws) => {
      ws.send(new Uint8Array(32));
      secondDial.resolve();
    },
    message: () => undefined,
  },
});
afterAll(() => relay.stop(true));

let uplink: Uplink | undefined;
afterEach(() => uplink?.stop());

test("an uplink whose socket does not open in time says so and dials again, long before the silence bound (#4770)", async () => {
  const states: UplinkState[] = [];
  uplink = await Uplink.start({
    relayUrl: `http://127.0.0.1:${relay.port}`,
    signer: ed25519Signer(generateSigningKey()),
    onSession: () => undefined,
    openMs: 200,
    silenceMs: 3_600_000,
    onState: (state) => void states.push(state),
  });
  await secondDial.promise;
  expect(states.find((state) => state.state === "waiting")).toMatchObject({
    code: 4408,
    reason: "the connection to the relay did not open within 1 s",
  });
});
