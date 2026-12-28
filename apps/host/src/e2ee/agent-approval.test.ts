import { agentPairingCode, CloseCode, generateX25519 } from "@doriface/crypto";
import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { machine, MeshFixture } from "../testing/mesh-history.ts";
import { passOf } from "../testing/passes.ts";
import { letIn, linkOf, pairingHost, runSession } from "../testing/pairing-harness.ts";
import { passFor } from "../state/first-device.ts";
import { admitPairing } from "./admit.ts";

/** An agent offer redeemed over its link: the request the owner is asked about, and the session that waits on it. */
async function agentAsks() {
  const host = pairingHost({ agentOffer: true });
  const run = runSession(host, { kind: "lan" }, linkOf(host, "claude"));
  const join = await host.approvals.next();
  return { host, run, join };
}

describe("an agent offer's pairing waits for an owner (#2939)", () => {
  test("is a pending request, never a device, until an owner answers", async () => {
    const { host, join } = await agentAsks();
    expect(join).toMatchObject({ kind: "agent", name: "claude", joinerConfirmed: true });
    expect(join.expiresAt).toBe(host.offer.expiresAt);
    expect(host.deps.devices.list()).toEqual([]);
    // The offer is spent as the handshake confirms: a second party cannot pair on it while this one waits.
    expect(host.pairing.read()).toBeUndefined();
  });

  test("the code the owner compares is the one the agent computes from the same handshake", async () => {
    const { run, join } = await agentAsks();
    const client = await run.client;
    if (client === undefined) throw new Error("the agent's handshake failed");
    expect(join.code).toBe(agentPairingCode(client.handshakeHash));
  });

  test("a waiting agent has no session, so it reads none of this host's documents, the joins one included", async () => {
    const { run } = await agentAsks();
    const settled = await Promise.race([run.host.then(() => "session"), Promise.resolve("waiting")]);
    expect(settled).toBe("waiting");
  });

  test("an approval stores the device and lets the session go on", async () => {
    const { host, run, join } = await agentAsks();
    expect(host.approvals.decide(join.nonce, true, join.code)).toBe(true);
    expect(await run.host).toBeDefined();
    expect(host.deps.devices.list().map((device) => device.name)).toEqual(["claude"]);
  });

  test("a denial closes the session with its reason and leaves no device", async () => {
    const { host, run, join } = await agentAsks();
    const closed = new Promise<{ code: number | undefined; reason: string | undefined }>((resolve) => {
      run.clientEnd.onClose((error) =>
        resolve({ code: (error as { code?: number } | undefined)?.code, reason: error?.message }),
      );
    });
    expect(host.approvals.decide(join.nonce, false)).toBe(true);
    expect(await run.host).toBeUndefined();
    expect(await closed).toMatchObject({ code: CloseCode.UnknownDevice });
    expect(host.deps.devices.list()).toEqual([]);
    expect(host.logs.some((line) => line.includes("the owner denied this device"))).toBe(true);
  });

  test("an expiry ends the request with the offer and leaves no device", async () => {
    const { host, run, join } = await agentAsks();
    // The same settle the offer's expiry timer runs (PendingJoins), driven here instead of waiting ten minutes.
    expect(host.approvals.expire(join.nonce)).toBe(true);
    expect(await run.host).toBeUndefined();
    expect(host.deps.devices.list()).toEqual([]);
    expect(host.logs.some((line) => line.includes("no owner approved this device"))).toBe(true);
  });

  test("an agent that hangs up ends its request: an owner then has nothing to approve", async () => {
    const { host, run, join } = await agentAsks();
    run.clientEnd.close();
    expect(await run.host).toBeUndefined();
    expect(host.approvals.list()).toEqual([]);
    expect(host.approvals.decide(join.nonce, true, join.code)).toBe(false);
    expect(host.deps.devices.list()).toEqual([]);
  });

  test.each(["a device", "another member of the mesh"] as const)(
    "the app's offer, opened while nothing was connected, asks once %s is connected before it is used",
    async (what) => {
      let mesh: MeshFixture | undefined;
      const host = pairingHost({
        mesh: (dir) => {
          mesh = new MeshFixture(dir, machine("studio"));
          return mesh.store;
        },
      });
      expect(host.pairing.read()?.unasked).toBe("script-device");
      if (what === "a device") host.deps.devices.add(generateX25519().publicKey, "first");
      else mesh?.admit(mesh.founder, machine("laptop"));
      const run = runSession(host, { kind: "lan" }, { ...linkOf(host, "second"), wait: true });
      const join = await host.approvals.next();
      expect(join).toMatchObject({ kind: "device", name: "second" });
      expect(host.deps.devices.list().map(({ name }) => name)).not.toContain("second");
      host.approvals.decide(join.nonce, true, join.code);
      expect(await run.host).toBeDefined();
      expect(host.deps.devices.list().map(({ name }) => name)).toContain("second");
      // It was asked about, so the log does not say otherwise.
      expect(host.logs).toContain('asking the owner about "second": it is not certain to be the first device');
      expect(host.logs).toContain('paired device "second"');
      expect(host.logs).not.toContain('nobody was asked about "second" (script-device)');
    },
  );

  test("a device is asked about when its offer's file names a machine's way in", async () => {
    const host = pairingHost();
    const file = path.join(host.dir, "pairing.json");
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), unasked: "script-machine" }));
    expect(host.pairing.read()?.unasked).toBe("script-machine");
    const run = runSession(host, { kind: "lan" }, { ...linkOf(host, "phone"), wait: true });
    expect(await host.approvals.next()).toMatchObject({ kind: "device", name: "phone" });
    expect(host.deps.devices.list()).toEqual([]);
    await letIn(host);
    expect(await run.host).toBeDefined();
  });

  test("a claim that comes while another process writes the devices is asked about", async () => {
    const host = pairingHost();
    Object.assign(host.deps.devices, { whileFree: () => undefined });
    const run = runSession(host, { kind: "lan" }, { ...linkOf(host, "phone"), wait: true });
    await letIn(host);
    expect(await run.host).toBeDefined();
    expect(host.deps.devices.recent(new Date())).toMatchObject([{ name: "phone" }]);
    expect(host.deps.devices.recent(new Date())[0]?.unasked).toBeUndefined();
  });

  test("of two devices at once, on one invite or on two, one comes in without a question", async () => {
    const one = pairingHost();
    const same = ["a", "b"].map((name) => runSession(one, { kind: "lan" }, linkOf(one, name)).host);
    expect((await Promise.all(same)).filter((secure) => secure !== undefined)).toHaveLength(1);
    expect(one.deps.devices.list()).toHaveLength(1);

    const two = pairingHost();
    // Both claims stand before either device is stored: the second invite took the first one's place meanwhile.
    const claims = [0, 1].map(() => {
      const claim = two.pairing.claimLink();
      two.pairing.offer(Date.now(), false, false, undefined, undefined, undefined, passOf("script-device"));
      if ("refused" in claim) throw new Error(claim.reason);
      return claim;
    });
    const decide = () => passFor("script-device", two.deps.devices, undefined);
    const admitted = claims.map((claim, index) =>
      admitPairing(claim, two.deps.devices, generateX25519().publicKey, `phone ${index}`, decide),
    );
    expect(admitted).toEqual([{ ok: true }, undefined]);
    expect(two.deps.devices.list().map(({ name }) => name)).toEqual(["phone 0"]);
  });

  test("a host that cannot ask an owner refuses an agent and stores nothing (#2993)", async () => {
    const host = pairingHost({ agentOffer: true });
    const { approvals: _approvals, ...deps } = host.deps;
    const run = runSession({ ...host, deps }, { kind: "lan" }, linkOf(host, "claude"));
    expect(await run.host).toBeUndefined();
    expect(host.deps.devices.list()).toEqual([]);
    expect(host.logs.some((line) => line.includes("this host cannot ask an owner to approve a device"))).toBe(true);
  });

  test("a device offer still pairs at once, with no request", async () => {
    const host = pairingHost();
    const run = runSession(host, { kind: "lan" }, linkOf(host, "phone"));
    expect(await run.host).toBeDefined();
    expect(host.approvals.list()).toEqual([]);
    expect(host.deps.devices.list().map((device) => device.name)).toEqual(["phone"]);
    expect(host.logs).toContain('nobody was asked about "phone" (script-device)');
  });
});
