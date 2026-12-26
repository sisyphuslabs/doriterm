import { generateX25519, type SecureSession } from "@doriface/crypto";
import { CodedCloseError, memoryLinkPair } from "@doriface/crypto/testing";
import { encodeFrame, FrameKind } from "@doriface/protocol";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { settle } from "./mesh/testing/fake-clock.ts";
import { CLIENT, dial, gatewayOn } from "./testing/gateway-harness.ts";
import { machine } from "./testing/mesh-history.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dh-round-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A gateway whose mesh has a member, and a round the test starts and ends. */
function rig() {
  const [founder, member] = [machine("founder"), machine("member")];
  let running: PromiseWithResolvers<void> | undefined;
  const round = {
    get running() {
      return running !== undefined;
    },
    over: async () => running?.promise,
  };
  const setup = gatewayOn(founder, member, { dir, round });
  return {
    founder,
    member,
    setup,
    starts: () => void (running = Promise.withResolvers()),
    ends: () => {
      running?.resolve();
      running = undefined;
    },
  };
}

/** Drops the session's link and brings the client back on a new one; says whether it is back. */
function comesBack(setup: ReturnType<typeof rig>["setup"], session: Awaited<ReturnType<typeof dial>>) {
  const client = session.client as SecureSession;
  client.allowResume();
  client.lost(new CodedCloseError(1006, "dropped"));
  session.hostEnd.end(new CodedCloseError(1006, "dropped"));
  const [clientEnd, hostEnd] = memoryLinkPair();
  const back = { now: false, done: client.resume(clientEnd).then(() => void (back.now = true)) };
  const wire = Object.assign(hostEnd, { flushed: () => Promise.resolve(), readWhen: () => undefined });
  void setup.gateway.serveE2ee(wire, { kind: "lan" });
  return back;
}

describe("members' sessions and the mesh's round", () => {
  test("a member's session waits unanswered, then goes on by itself with what it had sent", async () => {
    const { founder, member, setup, starts, ends } = rig();
    starts();
    const dialed = dial(setup, member.identity.noise, founder, CLIENT);
    await settle();
    expect(setup.opened()).toBe(0);
    ends();
    const session = await dialed;
    await setup.pipe.reached;
    expect([setup.opened(), setup.pipe.text(), session.hostEnd.closeCode]).toEqual([1, CLIENT, undefined]);
  });

  test("a paired device that is no member does not wait, nor does the mesh stream", async () => {
    const { founder, member, setup, starts } = rig();
    const phone = generateX25519();
    setup.devices.add(phone.publicKey, "phone");
    starts();
    await dial(setup, phone, founder, CLIENT);
    await setup.pipe.reached;
    expect(setup.opened()).toBe(1);
    const sync = await dial(setup, member.identity.noise, founder, undefined, "mesh");
    expect(sync.hostEnd.closeCode).toBe(1000);
  });

  test("an open session is left alone while a round runs", async () => {
    const { founder, member, setup, starts } = rig();
    const session = await dial(setup, member.identity.noise, founder, CLIENT);
    await setup.pipe.reached;
    starts();
    const typed = new TextDecoder().decode(encodeFrame(1, FrameKind.Data, new TextEncoder().encode("typed\n")));
    session.send(typed);
    await settle();
    expect(setup.pipe.text()).toBe(CLIENT + typed);
  });

  test("a client that dropped alone comes back at once: no round runs while the host stayed connected", async () => {
    const { founder, member, setup } = rig();
    const session = await dial(setup, member.identity.noise, founder, CLIENT);
    await setup.pipe.reached;
    const back = comesBack(setup, session);
    await settle();
    expect(back.now).toBe(true);
  });

  test("a client that comes back while a round runs waits for it, and keeps its session", async () => {
    const { founder, member, setup, starts, ends } = rig();
    const session = await dial(setup, member.identity.noise, founder, CLIENT);
    await setup.pipe.reached;
    starts();
    const back = comesBack(setup, session);
    await settle();
    expect(back.now).toBe(false);
    ends();
    await back.done;
    expect(setup.opened()).toBe(1);
  });
});
