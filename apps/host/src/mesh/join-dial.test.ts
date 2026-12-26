import { buildPairingUrl, createPairingOffer, DEFAULT_RELAY_URL, fingerprintOf, pairingSlotOf } from "@doriface/crypto";
import { OPEN_POLICY } from "@doriface/policy";
import { afterEach, describe, expect, test } from "bun:test";
import { parseTarget } from "../connect/target.ts";
import { LiveSessions } from "../e2ee/sessions.ts";
import { PairingSlots } from "../pairing-slots.ts";
import { DeviceStore } from "../state/devices.ts";
import { PairingStore } from "../state/pairing.ts";
import { admitMembers, failure, ownOf, removeSides, side, type Side } from "../testing/join-harness.ts";
import { HostMesh } from "./host-mesh.ts";
import {
  alreadyJoined,
  inMeshAlready,
  joinMesh,
  type JoinOptions,
  meshLeaveCommand,
  OFFER_WITHDRAWN,
} from "./join-dial.ts";
import type { PendingJoin } from "./pending-joins.ts";

afterEach(removeSides);

const log = (): void => {};
const PENDING: PendingJoin = {
  nonce: "waiting",
  name: "beta",
  noisePub: "noise-beta",
  hostId: "h",
  fingerprint: "f",
  expiresAt: 0,
  kind: "machine",
  code: "123 456",
  joinerConfirmed: false,
};

const inviter = side("inviter");
const linkTo = (mesh: boolean): string =>
  buildPairingUrl({
    webOrigin: "https://doriface.example",
    hostId: inviter.m.identity.hostId,
    noiseStaticPub: inviter.m.identity.noise.publicKey,
    signPub: inviter.m.identity.sign.publicKey,
    linkSecret: createPairingOffer().linkSecret,
    relayUrl: DEFAULT_RELAY_URL,
    mesh,
  });

/** Joins with a socket factory that refuses to connect, so "dialed" means the refusals let the join through. */
function attempt(joiner: Side, target: string, extra: Partial<JoinOptions> = {}) {
  const dials: string[] = [];
  const asked: string[] = [];
  const options: JoinOptions = {
    stateDir: joiner.dir,
    identity: joiner.m.identity,
    target: parseTarget(target),
    fingerprint: undefined,
    ...ownOf(joiner),
    yes: false,
    confirm: async (question) => {
      asked.push(question);
      return false;
    },
    relayUrl: undefined,
    defaultRelayUrl: DEFAULT_RELAY_URL,
    createSocket: (url) => {
      dials.push(url);
      throw new Error("dialed");
    },
    log: () => {},
    ...extra,
  };
  const joined = joinMesh(options);
  return { outcome: failure(joined), joined, dials, asked };
}

describe("J-2: code comparison replaces the fingerprint question, with an optional extra pin", () => {
  test.each([[false], [true]])(
    "a code without --fingerprint (yes=%p) reaches the slot lookup without asking",
    async (yes) => {
      let lookedUp = false;
      const relay = Bun.serve({
        port: 0,
        fetch() {
          lookedUp = true;
          return new Response(null, { status: 404 });
        },
      });
      try {
        const run = attempt(side("joiner"), "7KQ3 9D2M", { yes, relayUrl: relay.url.toString() });
        expect(await run.outcome).toContain("no host is offering this code");
        expect(lookedUp).toBe(true);
        expect(run.asked).toEqual([]);
        expect(run.dials).toEqual([]);
      } finally {
        await relay.stop(true);
      }
    },
  );

  test("a code with a fingerprint shorter than 4 groups is refused before any dial", async () => {
    const run = attempt(side("joiner"), "7KQ39D2M", { fingerprint: "3FA9", yes: true });
    expect(await run.outcome).toContain("--fingerprint wants at least the first 4 groups");
    expect(run.dials).toEqual([]);
  });

  test("a link dials before asking because its comparison code comes from the authenticated session", async () => {
    const asked = attempt(side("joiner"), linkTo(true));
    expect(await asked.outcome).toBe("dialed");
    expect(asked.asked).toEqual([]);
    expect(asked.dials).toHaveLength(1);
    const yes = attempt(side("joiner"), linkTo(true), { yes: true });
    expect(await yes.outcome).toBe("dialed");
    expect(yes.asked).toEqual([]);
  });

  test.each([false, true])("a supplied fingerprint is checked before dialing with yes=%s", async (yes) => {
    const mismatch = attempt(side("joiner"), linkTo(true), { yes, fingerprint: "FFFF FFFF FFFF FFFF" });
    expect(await mismatch.outcome).toContain("fingerprint");
    expect(mismatch.dials).toEqual([]);
    const matched = attempt(side("joiner"), linkTo(true), {
      yes,
      fingerprint: fingerprintOf(inviter.m.identity.noise.publicKey),
    });
    expect(await matched.outcome).toBe("dialed");
    expect(matched.dials).toHaveLength(1);
  });
});

describe("refusals before dialing", () => {
  test("a device pairing link is refused: it joins nothing", async () => {
    const run = attempt(side("joiner"), linkTo(false), { yes: true });
    expect(await run.outcome).toBe("this link pairs a device: run doriface-host mesh pair on the member");
    expect(run.dials).toEqual([]);
  });

  test("a join refused before dialing keeps the host's own mesh offer", async () => {
    const joiner = side("joiner");
    const offer = new PairingStore(joiner.dir).offer(Date.now(), true);
    let withdrawn = 0;
    const run = attempt(joiner, linkTo(true), { yes: true, name: "t7", offerWithdrawn: () => void withdrawn++ });
    expect(await run.outcome).toBe('"t7" is not a valid mesh name');
    expect(new PairingStore(joiner.dir).read()?.code).toBe(offer.code);
    expect(withdrawn).toBe(0);
  });

  test("a host already in a mesh, and a name herdr would refuse, are refused", async () => {
    const member = side("member");
    member.mesh.found(member.m.identity, ownOf(member));
    const inMesh = attempt(member, linkTo(true), { yes: true });
    const { dir: stateDir, m } = member;
    // Alone in its own mesh, as after Use this computer: the person is told what it is and the way out (#5263).
    expect(await inMesh.outcome).toStartWith("this computer has a mesh of its own already. ");
    expect(await inMesh.outcome).toContain(`doriface-host mesh leave --state-dir '${stateDir}'`);
    admitMembers(member, ["other"]);
    expect(await attempt(member, linkTo(true), { yes: true }).outcome).toContain("already: run mesh leave first");
    // Another mesh's invite is not one into its own (#5263).
    expect(alreadyJoined({ stateDir, identity: m.identity, target: parseTarget(linkTo(true)), log })).toBeUndefined();
    const badName = attempt(side("joiner"), linkTo(true), { yes: true, name: "t7" });
    expect(await badName.outcome).toBe('"t7" is not a valid mesh name');
    expect([...inMesh.dials, ...badName.dials]).toEqual([]);
  });
});

describe("J-4: a join withdraws the host's own open mesh offer (#1301)", () => {
  test("the offer is withdrawn, the running host is told, and the join dials", async () => {
    const joiner = side("joiner");
    new PairingStore(joiner.dir).offer(Date.now(), true);
    let withdrawn = 0;
    const run = attempt(joiner, linkTo(true), { yes: true, offerWithdrawn: () => void withdrawn++ });
    expect(await run.outcome).toBe(`dialed. ${OFFER_WITHDRAWN}`);
    expect(run.dials).toHaveLength(1);
    expect(new PairingStore(joiner.dir).read()).toBeUndefined();
    expect(withdrawn).toBe(1);
  });

  test("the host's own invite is refused before its offer is withdrawn", async () => {
    const joiner = side("joiner");
    const offer = new PairingStore(joiner.dir).offer(Date.now(), true);
    const ownLink = buildPairingUrl({
      webOrigin: "https://doriface.example",
      hostId: joiner.m.identity.hostId,
      noiseStaticPub: joiner.m.identity.noise.publicKey,
      signPub: joiner.m.identity.sign.publicKey,
      linkSecret: offer.linkSecret,
      relayUrl: DEFAULT_RELAY_URL,
      mesh: true,
    });
    const run = attempt(joiner, ownLink, { yes: true });
    expect(await run.outcome).toBe("this invite is this host's own: run mesh join on the machine that joins");
    expect(run.dials).toEqual([]);
    expect(new PairingStore(joiner.dir).read()?.code).toBe(offer.code);
  });

  test("a failure after the withdrawal keeps its error as the cause, with one period before the note", async () => {
    const joiner = side("joiner");
    new PairingStore(joiner.dir).offer(Date.now(), true);
    const refused = new Error("the relay refused this dial.");
    const run = attempt(joiner, linkTo(true), {
      yes: true,
      createSocket: () => {
        throw refused;
      },
    });
    const error: unknown = await run.joined.then(
      () => undefined,
      (failed: unknown) => failed,
    );
    expect(error).toBeInstanceOf(Error);
    expect(Reflect.get(Object(error), "message")).toBe(`the relay refused this dial. ${OFFER_WITHDRAWN}`);
    expect(Reflect.get(Object(error), "cause")).toBe(refused);
  });

  test("a device pairing offer is left open", async () => {
    const joiner = side("joiner");
    const offer = new PairingStore(joiner.dir).offer(Date.now(), false);
    let withdrawn = 0;
    const run = attempt(joiner, linkTo(true), { yes: true, offerWithdrawn: () => void withdrawn++ });
    expect(await run.outcome).toBe("dialed");
    expect(new PairingStore(joiner.dir).read()?.code).toBe(offer.code);
    expect(withdrawn).toBe(0);
  });

  test("on the running host, the offer's pending joins expire and its relay slot is released", async () => {
    const joiner = side("joiner");
    const released = Promise.withResolvers<string>();
    const registrar = { register: async () => "registered" as const, release: released.resolve };
    const slots = new PairingSlots(new PairingStore(joiner.dir), joiner.m.identity.noise.publicKey, registrar, log);
    const host = new HostMesh({
      stateDir: joiner.dir,
      identity: joiner.m.identity,
      mesh: joiner.mesh,
      slots,
      sessions: new LiveSessions(new DeviceStore(joiner.dir), log, joiner.mesh),
      policy: OPEN_POLICY,
      hc: { hc: "hc" },
      relay: { url: undefined },
      floor: () => undefined,
      log,
    });
    const offer = await host.pair(false);
    const asked = host.pending.ask({ ...PENDING, expiresAt: offer.expiresAt });
    const run = attempt(joiner, linkTo(true), { yes: true, offerWithdrawn: () => host.offerWithdrawn() });
    expect(await run.outcome).toBe(`dialed. ${OFFER_WITHDRAWN}`);
    expect(await asked).toBe("expired");
    expect(await released.promise).toBe(pairingSlotOf(offer.code));
    slots.stop();
  });
});

describe("the mesh leave command for each shell (#5262)", () => {
  test("Windows gets a PowerShell command, the paths literal-quoted for spaces, apostrophes and $", () => {
    const stateDir = "C:\\Users\\O\u2019Brien\u2018s\u201A\u201B $\\state";
    const program = "C:\\Program Files\\Doriterm's $app\\doriface-host.exe";
    expect(meshLeaveCommand(stateDir, "win32", program)).toBe(
      "& 'C:\\Program Files\\Doriterm''s $app\\doriface-host.exe' mesh leave --state-dir 'C:\\Users\\O\u2019\u2019Brien\u2018\u2018s\u201A\u201A\u201B\u201B $\\state'",
    );
  });

  test("a source run on Windows still calls the quoted command with &", () => {
    expect(meshLeaveCommand("C:\\state", "win32")).toBe("& 'doriface-host' mesh leave --state-dir 'C:\\state'");
  });

  test("Linux and macOS keep the POSIX command and quoting", () => {
    const stateDir = "/home/o'brien/$state";
    expect(meshLeaveCommand(stateDir, "darwin")).toBe(
      `doriface-host mesh leave --state-dir '${stateDir.replaceAll("'", "'\\''")}'`,
    );
    expect(meshLeaveCommand(stateDir, "linux", "/opt/doriterm's/doriface-host")).toBe(
      "'/opt/doriterm'\\''s/doriface-host' mesh leave --state-dir '/home/o'\\''brien/$state'",
    );
  });

  test("the refusal names PowerShell on Windows only, and keeps today's words on Linux and macOS", () => {
    const member = side("member");
    member.mesh.found(member.m.identity, ownOf(member));
    const index = member.mesh.authorizeIndex();
    const windows = inMeshAlready("m1", index, "C:\\state", "win32");
    expect(windows.message).toContain("To join another one, run this here in PowerShell, then join again:");
    expect(windows.message).toContain(`then join again: ${windows.leave}\n`);
    for (const platform of ["linux", "darwin"] as const) {
      const other = inMeshAlready("m1", index, "/state", platform);
      expect(other.message).toContain("To join another one, run this here, then join again:");
      expect(other.message).not.toContain("PowerShell");
    }
  });
});
