import { base64urlEncode, fingerprintOf } from "@doriface/crypto";
import { signCard } from "@doriface/mesh";
import { MeshLines } from "@doriface/mesh/join";
import { afterEach, describe, expect, test } from "bun:test";
import { cardBody } from "../state/mesh.ts";
import { failure, inviteDeps, joinerContext, runJoin, side, type Side } from "../testing/join-harness.ts";
import { noiseOf } from "../testing/mesh-history.ts";
import { clearRosterResumes, fixture, open, required } from "../testing/roster-resume-harness.ts";
import { exchange, setup } from "../testing/roster-harness.ts";
import { welcome } from "../testing/client-propagation-harness.ts";
import { PendingJoins } from "./pending-joins.ts";
import { passOf } from "../testing/passes.ts";

afterEach(clearRosterResumes);

function autoJoins(): PendingJoins {
  const pending = new PendingJoins();
  pending.setAuto(passOf("script-machine"), Date.now() + 60_000);
  return pending;
}

function noticesOf(host: Side) {
  return host.mesh.joinLog.standing(new Date());
}

describe("every way to join records one notice on this host, with the fields at the join", () => {
  test("a machine approved in a terminal or on a device", async () => {
    const a = side("alpha");
    const b = side("beta");
    const pending = new PendingJoins();
    const run = runJoin(inviteDeps(a, pending), joinerContext(b, a), b.m.identity.noise.publicKey);
    const asked = await pending.next();
    pending.decide(asked.nonce, true, asked.code);
    await run.joined;
    await run.invited;
    expect(noticesOf(a)).toHaveLength(1);
    expect(noticesOf(a)[0]).toMatchObject({
      hostId: b.m.identity.hostId,
      name: "beta",
      admittedBy: a.m.identity.hostId,
      fingerprint: fingerprintOf(b.m.identity.noise.publicKey),
    });
    expect(noticesOf(b)).toEqual([]);
  });

  test("a first join that founds the mesh is announced to the founder", async () => {
    const a = side("alpha");
    const b = side("beta");
    const run = runJoin(inviteDeps(a, autoJoins()), joinerContext(b, a), b.m.identity.noise.publicKey);
    await run.joined;
    await run.invited;
    expect(a.mesh.read()?.records.map((record) => record.body)).toHaveLength(2);
    expect(noticesOf(a)).toHaveLength(1);
    expect(noticesOf(a)[0]).toMatchObject({
      hostId: b.m.identity.hostId,
      name: "beta",
      admittedBy: a.m.identity.hostId,
      fingerprint: fingerprintOf(b.m.identity.noise.publicKey),
    });
    expect(noticesOf(b)).toEqual([]);
  });

  test("mesh pair --auto", async () => {
    const a = side("alpha");
    const b = side("beta");
    const run = runJoin(inviteDeps(a, autoJoins()), joinerContext(b, a), b.m.identity.noise.publicKey);
    await run.joined;
    await run.invited;
    expect(noticesOf(a).map((entry) => [entry.hostId, entry.name, entry.admittedBy])).toEqual([
      [b.m.identity.hostId, "beta", a.m.identity.hostId],
    ]);
    expect(noticesOf(b)).toEqual([]);
  });

  test("a phone or browser joins as a client member", async () => {
    expect(await clientJoin("browser")).toMatchObject({ name: "browser" });
  });

  test("an assistant joins as a member", async () => {
    expect(await clientJoin("claude")).toMatchObject({ name: "claude" });
  });

  test("a paired device is admitted on the roster", async () => {
    const { a, c, deps } = setup();
    await exchange(deps, c);
    expect(noticesOf(a)).toHaveLength(1);
    expect(noticesOf(a)[0]).toMatchObject({
      hostId: c.m.identity.hostId,
      name: "browser",
      admittedBy: a.m.identity.hostId,
      fingerprint: fingerprintOf(c.m.identity.noise.publicKey),
    });
  });
});

async function clientJoin(name: string) {
  const f = fixture();
  const client = side(name);
  await f.host.pair();
  const dial = await open(f, "pair", client);
  const lines = new MeshLines(required(dial.joined), ["offer", "reveal", "records", "done", "refused"]);
  f.host.serve(required(dial.host));
  const offer = await lines.next();
  if (offer.t !== "offer") throw new Error(`expected offer, got ${offer.t}`);
  lines.send({
    t: "card",
    ...signCard(
      cardBody(
        client.m.identity,
        { name, hcId: "", devicePub: noiseOf(client.m) },
        offer.mesh,
        offer.inviter,
        offer.nonce,
        "client",
      ),
      client.m.identity.sign.secretKey,
    ),
    sas: base64urlEncode(new Uint8Array(32).fill(17)),
  });
  if ((await lines.next()).t !== "reveal") throw new Error("no reveal");
  const pending = await f.host.pending.next();
  f.host.pending.decide(pending.nonce, true, pending.code);
  lines.send({ t: "confirm" });
  await welcome(lines);
  const entries = noticesOf(f.a);
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({
    hostId: client.m.identity.hostId,
    admittedBy: f.a.m.identity.hostId,
    fingerprint: fingerprintOf(client.m.identity.noise.publicKey),
  });
  return entries[0];
}

test("a refused join records no notice", async () => {
  const a = side("alpha");
  const b = side("beta");
  const pending = new PendingJoins();
  const run = runJoin(inviteDeps(a, pending), joinerContext(b, a), b.m.identity.noise.publicKey);
  const asked = await pending.next();
  pending.decide(asked.nonce, false);
  expect(await failure(run.invited)).toContain("denied");
  expect(a.mesh.joinLog.standing(new Date())).toEqual([]);
});
