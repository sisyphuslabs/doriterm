import { buildPairingDeepLink, fingerprintOf, generateHostIdentity } from "@doriface/crypto";
import { JoinRefused } from "@doriface/mesh/join";
import {
  isJsonObject,
  type JsonValue,
  MESH_APPROVAL_DOC,
  MESH_OFFER_DOC,
  type MeshPendingJoin,
  SOLO_JOINS_DOC,
  SOLO_JOINS_VERSION,
} from "@doriface/protocol";
import { describe, expect, test } from "bun:test";
import type { MemberTarget } from "../connection/settings.ts";
import { memoryStore } from "../storage/idb.ts";
import { AdmissionEnded } from "./admission.ts";
import { loadBrowserIdentity } from "./identity.ts";
import { slotKeys } from "./identity-slots.ts";
import { joinedStore, meshFixture } from "./mesh-fixture.test-support.ts";
import { MembershipStore } from "./membership.ts";
import type { RosterContext } from "./roster-client.ts";
import { type DocCalls, type JoinWith, type OwnJoin, ownJoinOf, thisComputerTalk } from "./this-computer.ts";

const NOW = 1_800_000_000_000;
const CODE = "482 913";
const OWN_NONCE = "b3duLWpvaW4tb2YtdGhpcy1kZXZpY2U";
const NOBODY: MemberTarget = { hostId: "", hostName: "", hostKey: "", directUrl: "" };

const pendingOf = (join: Omit<MeshPendingJoin, "name" | "expiresAt" | "kind">): MeshPendingJoin => ({
  ...join,
  name: "a-device",
  expiresAt: new Date(NOW + 600_000).toISOString(),
  kind: "client",
});

/** Another device's join waiting on the same host, with the same code as this device's: only its key and id differ. */
function anotherJoin(): MeshPendingJoin {
  const other = generateHostIdentity();
  return pendingOf({
    nonce: "YW5vdGhlci1kZXZpY2Unc19qb2lu",
    hostId: other.hostId,
    fingerprint: fingerprintOf(other.noise.publicKey),
    code: CODE,
  });
}

/**
 * This computer's core as the desktop app reaches it over loopback. Its host answers a client offer request with an
 * invite link of its own keys (`serveMeshOffers`), and an approval as `PendingJoins.decide` does: taken for a listed
 * join whose code matches, gone otherwise. `expire()` ends every wait the way its deadline would.
 */
function thisComputer(initial: Readonly<Record<string, JsonValue>> = {}, offer: "link" | "expired" = "link") {
  const host = generateHostIdentity();
  const link = buildPairingDeepLink({
    hostId: host.hostId,
    noiseStaticPub: host.noise.publicKey,
    signPub: host.sign.publicKey,
    linkSecret: new Uint8Array(32).fill(7),
    relayUrl: "wss://relay.example",
    mesh: true,
  });
  const docs = new Map<string, { value: JsonValue; version: number }>(
    Object.entries(initial).map(([name, value]) => [name, { value, version: 1 }]),
  );
  const watchers = new Set<() => void>();
  const deadlines = new Set<() => void>();
  const written: { readonly name: string; readonly value: JsonValue }[] = [];
  const approved: string[] = [];
  let pending: readonly MeshPendingJoin[] = [];
  const write = (name: string, value: JsonValue): void => {
    docs.set(name, { value, version: (docs.get(name)?.version ?? 0) + 1 });
    for (const watch of watchers) watch();
  };
  const decide = (value: JsonValue): JsonValue => {
    if (!isJsonObject(value) || typeof value["approve"] !== "string") return value;
    const nonce = value["approve"];
    const held = pending.find((join) => join.nonce === nonce && join.code === value["code"]);
    if (held !== undefined) approved.push(nonce);
    return { ...value, decided: held !== undefined };
  };
  const calls: DocCalls = {
    get: async (name) => docs.get(name) ?? { value: null, version: 0 },
    async set(name, value, version) {
      if ((docs.get(name)?.version ?? 0) !== version) throw new Error("conflict");
      written.push({ name, value });
      write(name, value);
      if (name === MESH_APPROVAL_DOC) write(name, decide(value));
      const request = isJsonObject(value) && value["client"] === true ? value["request"] : undefined;
      if (name === MESH_OFFER_DOC && typeof request === "string") {
        write(
          MESH_OFFER_DOC,
          offer === "link" ? { request, link, expiresAt: NOW + 600_000 } : { request, expired: true },
        );
      }
    },
    until: (_names, read, _ms, late) =>
      new Promise((resolve, reject) => {
        const check = (): void =>
          void read().then((value) => {
            if (value === undefined) return false;
            watchers.delete(check);
            resolve(value);
            return true;
          }, reject);
        deadlines.add(() => {
          watchers.delete(check);
          reject(new JoinRefused(late));
        });
        watchers.add(check);
        check();
      }),
  };
  /** The host listing `joins` as pending, as its solo-joins document does while it is in no mesh. */
  const show = (...joins: readonly MeshPendingJoin[]): void => {
    pending = joins;
    write(SOLO_JOINS_DOC, { v: SOLO_JOINS_VERSION, self: host.hostId, pending: joins });
  };
  const expire = (): void => {
    for (const deadline of deadlines) deadline();
    deadlines.clear();
  };
  return { host, calls, docs, written, approved, show, expire, pending: () => pending };
}

async function contextOn(bundle: MembershipStore, storage = memoryStore()): Promise<RosterContext> {
  const identity = await loadBrowserIdentity(slotKeys(storage, ""), null);
  return { identity, bundle, source: { hostId: "", hostKey: "" }, name: "doriterm-desktop", action: "refresh" };
}

/** A join the host denied, as the joiner hears it on the wire. */
const denied: JoinWith = async () => {
  throw new JoinRefused("the join was denied on the inviting member");
};

const noRefresh = async (): Promise<void> => {
  throw new Error("a device with no mesh is not refreshed");
};

/** A join that shows `listed(own)` as the host's pending joins, then answers its code as this device's join would. */
function joinShowing(computer: ReturnType<typeof thisComputer>, listed: (own: OwnJoin) => readonly MeshPendingJoin[]) {
  const confirmed: boolean[] = [];
  const join: JoinWith = async (_offer, context, confirm) => {
    computer.show(...listed(ownJoinOf(context, CODE, OWN_NONCE)));
    confirmed.push(await confirm(CODE, OWN_NONCE));
  };
  return { join, confirmed };
}

const talkOn = (computer: ReturnType<typeof thisComputer>, join: JoinWith, adopted: string[] = []) =>
  thisComputerTalk({
    calls: computer.calls,
    refresh: noRefresh,
    adopt: (id) => void adopted.push(id),
    join,
    now: () => NOW,
  });

describe("the desktop app approves its own join on its own computer's host, and nothing else", () => {
  test("its own join, matched by join id, card id, device key and code, is approved and the device adopts the host", async () => {
    const computer = thisComputer();
    const adopted: string[] = [];
    const { join, confirmed } = joinShowing(computer, (own) => [pendingOf(own)]);
    await talkOn(computer, join, adopted)(NOBODY, await contextOn(new MembershipStore(memoryStore())));

    expect(computer.written.find((write) => write.name === MESH_OFFER_DOC)?.value).toMatchObject({ client: true });
    expect(confirmed).toEqual([true]);
    expect(computer.approved).toEqual([OWN_NONCE]);
    expect(adopted).toEqual([computer.host.hostId]);
  });

  test("another device's join with the same code is not approved and stays pending", async () => {
    const computer = thisComputer();
    const other = anotherJoin();
    const { join } = joinShowing(computer, (own) => [other, pendingOf(own)]);
    await talkOn(computer, join)(NOBODY, await contextOn(new MembershipStore(memoryStore())));

    expect(computer.approved).toEqual([OWN_NONCE]);
    expect(computer.pending()).toContainEqual(other);
  });

  test("with only another device's join pending, nothing is approved and the attempt ends at its deadline", async () => {
    const computer = thisComputer();
    const other = anotherJoin();
    const join: JoinWith = async (_offer, _context, confirm) => {
      computer.show(other);
      const answer = confirm(CODE, OWN_NONCE);
      computer.expire();
      await answer;
    };
    const attempt = talkOn(computer, join)(NOBODY, await contextOn(new MembershipStore(memoryStore())));

    await expect(attempt).rejects.toThrow("This computer's host did not show this device's join.");
    expect(computer.written.filter((write) => write.name === MESH_APPROVAL_DOC)).toEqual([]);
    expect(computer.pending()).toEqual([other]);
  });

  test("a join the host already answered is not answered again: the admission ends with the reason", async () => {
    const computer = thisComputer({ [MESH_APPROVAL_DOC]: { approve: OWN_NONCE, code: CODE, decided: false } });
    const { join } = joinShowing(computer, (own) => [pendingOf(own)]);
    const attempt = talkOn(computer, join)(NOBODY, await contextOn(new MembershipStore(memoryStore())));

    await expect(attempt).rejects.toBeInstanceOf(AdmissionEnded);
    expect(computer.written.filter((write) => write.name === MESH_APPROVAL_DOC)).toEqual([]);
  });

  test("an expired invite ends the admission before any join", async () => {
    const computer = thisComputer({}, "expired");
    let joins = 0;
    const attempt = talkOn(computer, async () => void (joins += 1))(
      NOBODY,
      await contextOn(new MembershipStore(memoryStore())),
    );

    await expect(attempt).rejects.toBeInstanceOf(AdmissionEnded);
    expect(joins).toBe(0);
  });

  test("a join the host denied ends the admission instead of being asked again", async () => {
    const computer = thisComputer();
    const attempt = talkOn(computer, denied)(NOBODY, await contextOn(new MembershipStore(memoryStore())));

    await expect(attempt).rejects.toBeInstanceOf(AdmissionEnded);
  });

  test("an invite open for someone else on this computer is left alone: the device asks again later", async () => {
    const open = { request: "a-phone-being-added", link: "doriface://pair#x", expiresAt: NOW + 60_000 };
    const computer = thisComputer({ [MESH_OFFER_DOC]: open });
    let joins = 0;
    const attempt = talkOn(computer, async () => void (joins += 1))(
      NOBODY,
      await contextOn(new MembershipStore(memoryStore())),
    );

    await expect(attempt).rejects.toBeInstanceOf(JoinRefused);
    await expect(attempt).rejects.not.toBeInstanceOf(AdmissionEnded);
    expect(computer.docs.get(MESH_OFFER_DOC)?.value).toEqual(open);
    expect(joins).toBe(0);
  });

  test("a member refreshes from this computer's machine with the key its mesh view holds for it", async () => {
    const storage = memoryStore();
    const mesh = meshFixture(["studio", "workshop"]);
    const self = mesh.hostIds[0] ?? "";
    const computer = thisComputer();
    const refreshed: MemberTarget[] = [];
    const adopted: string[] = [];
    const talk = thisComputerTalk({
      calls: computer.calls,
      refresh: async (member) => void refreshed.push(member),
      adopt: (hostId) => void adopted.push(hostId),
      now: () => NOW,
    });
    const bundle = await joinedStore(storage, mesh, "");
    await talk({ ...NOBODY, hostId: self }, await contextOn(bundle, storage));

    expect(refreshed.map((member) => member.hostId)).toEqual([self]);
    expect(refreshed[0]?.hostKey).not.toBe("");
    expect(adopted).toEqual([self]);
    expect(computer.written).toEqual([]);
  });
});
