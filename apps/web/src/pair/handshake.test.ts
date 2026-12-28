import { expect, test } from "bun:test";
import { BROWSER_DEPS } from "../connection/relay-deps.ts";
import { SlotNotEnrolled } from "../mesh/slot-authority.ts";
import { memoryStore } from "../storage/idb.ts";
import { checkedStatic, type KeyGrant } from "../storage/key-authority.ts";
import { KeyUnreadableError } from "../storage/stored-key.ts";
import { SuitePins } from "../connection/suite-pins.ts";
import { PairingFailedError, pairingFailureReason, pairWithHost } from "./handshake.ts";

test.each([
  ["code", 4400, "The code doesn't match this host. Check it and try again."],
  ["code", 4410, "No host is pairing with this code. It may have expired."],
  ["code", 4429, "Too many attempts for this code. Use the QR code or run doriface-host pair again."],
  ["link", 4400, "This pairing link doesn't match this host. Run doriface-host pair again."],
] as const)("a %s pairing closed with %i reads: %s", (mode, code, reason) => {
  expect(pairingFailureReason(mode, code)).toBe(reason);
});

test("a close code with no pairing meaning keeps the original error", () => {
  expect(pairingFailureReason("code", 1006)).toBeUndefined();
  expect(pairingFailureReason("link", undefined)).toBeUndefined();
});

test("a link pairing the relay rate-limits reads as person-facing copy", () => {
  expect(pairingFailureReason("link", 4429)).toBe(
    "Too many attempts from this network. Wait a few minutes and try again.",
  );
});

test("a relay that cannot be reached fails pairing with person-facing copy, not the raw error", async () => {
  const probe = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const port = probe.port;
  probe.stop(true);
  const offer = {
    hostId: "a".repeat(26),
    noiseStaticPub: new Uint8Array(32),
    signPub: new Uint8Array(32),
    secret: { mode: "link", linkSecret: new Uint8Array(32) },
    relayUrl: `http://127.0.0.1:${port}`,
    fingerprint: "",
    target: "device",
  } as const;
  const failure = await pairWithHost(offer, "phone").then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(failure instanceof PairingFailedError && failure.message).toBe(
    "The relay cannot be reached. Check the network and try again.",
  );
});

const OWN = "This browser could not use its own key, so pairing stopped. The invite still works: use it again.";
test.each([
  ["a key that is being removed", new SlotNotEnrolled("This mesh identity is being removed from this browser."), OWN],
  ["a key that cannot be read", new KeyUnreadableError("device-key"), new KeyUnreadableError("device-key").message],
  ["storage that does not answer", new Error("The database connection is closing."), OWN],
])("%s stops a link pairing without blaming the link (#5529)", async (_what, cause, reason) => {
  using relay = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request, server) => (server.upgrade(request) ? undefined : new Response(null, { status: 426 })),
    websocket: { message() {} },
  });
  const grant: KeyGrant = {
    check: () => Promise.reject(cause),
    current: () => Promise.resolve(true),
    bind: () => Promise.resolve(),
  };
  const key = { publicKey: new Uint8Array(32).fill(9), dh: () => Promise.resolve(new Uint8Array(32)) };
  const offer = {
    hostId: "a".repeat(26),
    noiseStaticPub: new Uint8Array(32).fill(9),
    signPub: new Uint8Array(32),
    secret: { mode: "link", linkSecret: new Uint8Array(32) },
    relayUrl: `http://127.0.0.1:${relay.port}`,
    fingerprint: "",
    target: "device",
  } as const;
  const failure = await pairWithHost(offer, "phone", {
    ...BROWSER_DEPS,
    loadDeviceKey: async () => checkedStatic(key, grant),
    pins: new SuitePins(memoryStore()),
  }).then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(failure instanceof PairingFailedError && failure.message).toBe(reason);
});
