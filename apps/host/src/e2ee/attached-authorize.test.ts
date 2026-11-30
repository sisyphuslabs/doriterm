import { decodeHello, encodeSessionHello, generateX25519, PayloadError } from "@doriface/crypto";
import { afterEach, expect, test } from "bun:test";
import { DeviceStore } from "../state/devices.ts";
import { ownOf, removeSides, side } from "../testing/join-harness.ts";
import { sessionPeer } from "./authorize.ts";

afterEach(removeSides);

test("an attached machine's line (#2997) admits a machine member only, never a paired device or an unknown key", () => {
  const a = side("alpha");
  const device = side("phone");
  const devices = new DeviceStore(a.dir);
  a.mesh.found(a.m.identity, ownOf(a));
  devices.add(device.m.identity.noise.publicKey, "phone");
  const peer = (key: Uint8Array) => sessionPeer("attached", key, a.mesh.authorizeIndex(), devices).kind;
  expect(peer(a.m.identity.noise.publicKey)).toBe("member");
  expect(peer(device.m.identity.noise.publicKey)).toBe("refused");
  expect(peer(generateX25519().publicKey)).toBe("refused");
});

test("the attached stream carries no early bytes: its name line comes after the handshake", () => {
  expect(decodeHello("IK", encodeSessionHello(undefined, "attached"))).toMatchObject({ stream: "attached" });
  expect(() => encodeSessionHello(new Uint8Array(1), "attached")).toThrow(PayloadError);
});
