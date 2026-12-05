import { base64urlEncode, buildPairingUrl, createPairingOffer } from "@doriface/crypto";
import { afterEach, expect, test } from "bun:test";
import { parseTarget } from "../connect/target.ts";
import { MeteredLink, type RelayLink } from "../relay/usage-link.ts";
import type { UsagePeer } from "../relay/usage-meter.ts";
import { failure, ownOf, removeSides, side } from "../testing/join-harness.ts";
import { joinMesh } from "./join-dial.ts";

afterEach(removeSides);

test("a join's relay socket to the inviter is counted as mesh traffic with the inviter, on the invite's relay", async () => {
  const relay = Bun.serve({
    port: 0,
    fetch: (request, server) => (server.upgrade(request) ? undefined : new Response("upgrade", { status: 426 })),
    websocket: { open: (ws) => ws.close(4404, "host offline"), message: () => {} },
  });
  const inviter = side("inviter");
  const joiner = side("joiner");
  const relayUrl = `http://127.0.0.1:${relay.port}`;
  const metered: { readonly peer: UsagePeer | undefined; readonly relayUrl: string | undefined }[] = [];
  try {
    const link = buildPairingUrl({
      webOrigin: "https://doriface.example",
      hostId: inviter.m.identity.hostId,
      noiseStaticPub: inviter.m.identity.noise.publicKey,
      signPub: inviter.m.identity.sign.publicKey,
      linkSecret: createPairingOffer().linkSecret,
      relayUrl,
      mesh: true,
    });
    const joined = joinMesh({
      stateDir: joiner.dir,
      identity: joiner.m.identity,
      target: parseTarget(link),
      fingerprint: undefined,
      ...ownOf(joiner),
      yes: true,
      confirm: async () => false,
      relayUrl: undefined,
      defaultRelayUrl: relayUrl,
      usage: {
        metered: (counted: RelayLink, peer?: UsagePeer, url?: string) => {
          metered.push({ peer, relayUrl: url });
          return new MeteredLink(counted, { received() {}, sent() {}, label() {}, end() {} });
        },
      },
      log: () => {},
    });
    await failure(joined);
    expect(metered).toEqual([
      { peer: { peer: base64urlEncode(inviter.m.identity.noise.publicKey), kind: "mesh" }, relayUrl },
    ]);
  } finally {
    await relay.stop(true);
  }
});
