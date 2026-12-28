import { rawStaticKey, secureLink, type SecureLink } from "@doriface/crypto";
import { memoryLinkPair } from "@doriface/crypto/testing";
import { signCard } from "@doriface/mesh";
import { OPEN_POLICY } from "@doriface/policy";
import { afterEach, expect, test } from "bun:test";
import { acceptE2ee } from "../e2ee/accept.ts";
import { DeviceStore } from "../state/devices.ts";
import { cardBody } from "../state/mesh.ts";
import { PairingStore } from "../state/pairing.ts";
import { hostMesh, invite, log, removeHostMeshes } from "../testing/host-mesh-harness.ts";
import { failure, ownOf, removeSides, type Side, side } from "../testing/join-harness.ts";
import { runJoiner } from "./join.ts";
import { JOINER_EXPECTS, MeshLines } from "./lines.ts";

afterEach(() => {
  removeHostMeshes();
  removeSides();
});

/** A running host with one invite that asks, and machines that come on its link. */
async function invited() {
  const fixture = hostMesh();
  fixture.mesh.found(fixture.m.identity, { name: "alpha", hcId: "core" });
  const host = fixture.create();
  const { linkSecret } = await host.pair();
  const pairing = new PairingStore(fixture.dir);
  /** The pairing handshake of `joiner` on that link; undefined when the host refuses it. */
  const comes = async (joiner: Side): Promise<SecureLink | undefined> => {
    const [inviterEnd, joinerEnd] = memoryLinkPair();
    const deps = {
      identity: fixture.m.identity,
      mesh: fixture.mesh,
      pairing: new PairingStore(fixture.dir),
      devices: new DeviceStore(fixture.dir),
      policy: OPEN_POLICY,
      live: fixture.sessions,
      lanUrls: [],
      log,
    };
    const dialed = secureLink(joinerEnd, {
      role: "initiator",
      hostId: fixture.m.identity.hostId,
      staticKey: rawStaticKey(joiner.m.identity.noise),
      remoteStatic: fixture.m.identity.noise.publicKey,
      stream: "mesh",
      pairing: { mode: "link", linkSecret, name: joiner.m.name },
    }).catch(() => undefined);
    const served = await acceptE2ee(inviterEnd, deps, { kind: "relay" });
    if (served !== undefined) host.serve(served);
    return dialed;
  };
  const secureOf = async (joiner: Side): Promise<SecureLink> => {
    const secure = await comes(joiner);
    if (secure === undefined) throw new Error(`${joiner.m.name} was refused at its handshake`);
    return secure;
  };
  /** The joiner of this version: resolves with the mesh it joined. */
  const joins = (joiner: Side, secure: SecureLink): Promise<string> =>
    runJoiner(new MeshLines(secure, JOINER_EXPECTS), {
      invite,
      identity: joiner.m.identity,
      mesh: joiner.mesh,
      own: ownOf(joiner),
      dialed: { hostId: fixture.m.identity.hostId, noisePub: fixture.m.identity.noise.publicKey },
      deadline: Date.now() + 60_000,
      log,
      handshakeHash: secure.handshakeHash,
      yes: true,
      confirm: async () => true,
    });
  /** The owner types the digits of whoever waits next. */
  const letIn = async (): Promise<string> => {
    const { nonce, name, code } = await host.pending.next();
    host.pending.decide(nonce, true, code);
    return name;
  };
  return { fixture, host, secureOf, joins, letIn, stillGood: () => pairing.read() !== undefined };
}

/** A machine whose version knows no digits: it sends its card without its part of them. */
async function olderCard(joiner: Side, secure: SecureLink): Promise<MeshLines> {
  const lines = new MeshLines(secure, JOINER_EXPECTS);
  const offer = await lines.next();
  if (offer.t !== "offer") throw new Error(`expected an offer, got ${offer.t}`);
  const body = cardBody(joiner.m.identity, ownOf(joiner), offer.mesh, offer.inviter, offer.nonce);
  lines.expect("refused", "reveal", "records", "done");
  lines.send({ t: "card", ...signCard(body, joiner.m.identity.sign.secretKey) });
  return lines;
}

test("an older machine is told to update, stays out, and the same link lets an updated one in", async () => {
  const { fixture, host, secureOf, joins, letIn, stillGood } = await invited();
  const old = side("older");
  const lines = await olderCard(old, await secureOf(old));
  // The refusal comes as a line or as the reason of the close, whichever is read first.
  const answer = lines.next().then(
    (line) => (line.t === "refused" ? line.reason : line.t),
    (error: unknown) => (error instanceof Error ? error.message : ""),
  );
  expect(await answer).toContain("update it");
  expect([stillGood(), host.pending.list()]).toEqual([true, []]);

  const updated = side("updated");
  const joined = joins(updated, await secureOf(updated));
  expect(await letIn()).toBe("updated");
  await joined;
  expect(stillGood()).toBe(false);
  // The refused one is no part of what the owner said yes to, and its line takes nothing more.
  expect(fixture.mesh.authorizeIndex()?.isMemberHost(updated.m.identity.hostId)).toBe(true);
  expect(fixture.mesh.authorizeIndex()?.isMemberHost(old.m.identity.hostId)).toBe(false);
  expect(lines.closed).toBeDefined();
});

test("of two machines at once on one link one waits for the owner, and the other is told that the invite was used", async () => {
  const { fixture, host, secureOf, joins, letIn } = await invited();
  const [b, c] = [side("beta"), side("gamma")];
  // Both hold a finished handshake before either sends its card.
  const secures = [await secureOf(b), await secureOf(c)] as const;
  const ends = [failure(joins(b, secures[0])), failure(joins(c, secures[1]))];
  await letIn();
  const said = await Promise.all(ends);
  expect(said.filter((each) => each === "resolved")).toHaveLength(1);
  expect(said.filter((each) => each.includes("this invite was used"))).toHaveLength(1);
  expect(host.pending.list()).toEqual([]);
  expect(fixture.mesh.authorizeIndex()?.memberCount).toBe(2);
});

test("a machine that breaks off before its card leaves the link good, one that breaks off while it waits has used it", async () => {
  const { fixture, host, secureOf, stillGood } = await invited();
  const early = await secureOf(side("early"));
  await new MeshLines(early, JOINER_EXPECTS).next();
  early.close(1000, "gone");
  expect(stillGood()).toBe(true);

  const late = side("late");
  const secure = await secureOf(late);
  const ended = failure(
    runJoiner(new MeshLines(secure, JOINER_EXPECTS), {
      invite,
      identity: late.m.identity,
      mesh: late.mesh,
      own: ownOf(late),
      dialed: { hostId: fixture.m.identity.hostId, noisePub: fixture.m.identity.noise.publicKey },
      deadline: Date.now() + 60_000,
      log,
      handshakeHash: secure.handshakeHash,
      yes: true,
      confirm: async () => false,
    }),
  );
  await host.pending.next();
  expect(await ended).toBe("not joined");
  expect(stillGood()).toBe(false);
  await expect(secureOf(side("next"))).rejects.toThrow("refused at its handshake");
  expect(fixture.mesh.authorizeIndex()?.memberCount).toBe(1);
});
