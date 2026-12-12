import { base64urlEncode, generateX25519, rawStaticKey } from "@doriface/crypto";
import type { SessionClass } from "@doriface/relay-client";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { machine, MeshFixture } from "../testing/mesh-history.ts";
import { codeOf, pairingHost, runSession } from "../testing/pairing-harness.ts";
import { classOfSession, sessionClassOf } from "./session-class.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function meshedHost() {
  const dir = mkdtempSync(join(tmpdir(), "dh-session-class-"));
  dirs.push(dir);
  const [founder, member] = [machine("founder"), machine("member")];
  const mesh = new MeshFixture(dir, founder);
  mesh.admit(founder, member);
  return { host: pairingHost({ dir, mesh: () => mesh.store }), member };
}

/** Runs one session over a relay transport; records each class told and how many messages the host had sent then. */
async function classified(run: (classify: (found: SessionClass) => void) => ReturnType<typeof runSession>) {
  const told: { sessionClass: SessionClass; hostSent: number }[] = [];
  const runs: ReturnType<typeof runSession>[] = [];
  const session = run((sessionClass) => told.push({ sessionClass, hostSent: runs[0]?.hostEnd.sent.length ?? 0 }));
  runs.push(session);
  const secure = await session.host;
  await session.client;
  return { told, remembered: secure === undefined ? "refused" : classOfSession(secure) };
}

describe("a relay session is classified by its handshake before the host answers it (#3488)", () => {
  test.each([
    ["hc line", undefined],
    ["sync session", "mesh"],
  ] as const)("a machine member's %s is a mesh peer", async (_, stream) => {
    const { host, member } = meshedHost();
    const staticKey = rawStaticKey(member.identity.noise);
    const result = await classified((classify) =>
      runSession(host, { kind: "relay", classify }, undefined, { staticKey, stream }),
    );
    expect(result).toEqual({ told: [{ sessionClass: "peer", hostSent: 0 }], remembered: "peer" });
  });

  test("a paired device's hc session is a device", async () => {
    const { host } = meshedHost();
    const phone = generateX25519();
    host.deps.devices.add(phone.publicKey, "phone");
    const result = await classified((classify) =>
      runSession(host, { kind: "relay", classify }, undefined, { staticKey: rawStaticKey(phone) }),
    );
    expect(result).toEqual({ told: [{ sessionClass: "device", hostSent: 0 }], remembered: "device" });
  });

  test("a typed-code device pairing is a device", async () => {
    const host = pairingHost();
    const result = await classified((classify) => runSession(host, { ...host.relay, classify }, codeOf(host)));
    expect(result).toEqual({ told: [{ sessionClass: "device", hostSent: 0 }], remembered: "device" });
  });

  test("an unknown key is told nothing and refused as before", async () => {
    const { host } = meshedHost();
    const result = await classified((classify) => runSession(host, { kind: "relay", classify }, undefined));
    expect(result).toEqual({ told: [], remembered: "refused" });
  });
});

test("sessionClassOf: a machine member is a peer, a client member or a device is a device, a refusal is neither", () => {
  const { host, member: machineMember } = meshedHost();
  const member = host.deps.mesh?.authorizeIndex()?.member(base64urlEncode(machineMember.identity.noise.publicKey));
  if (member === undefined) throw new Error("the member is not in the index");
  expect([
    sessionClassOf({ kind: "member", member }),
    sessionClassOf({ kind: "client", member }),
    sessionClassOf({ kind: "device" }),
    sessionClassOf({ kind: "refused", reason: "unknown device" }),
  ]).toEqual(["peer", "device", "device", undefined]);
});
