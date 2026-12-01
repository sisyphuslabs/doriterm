import { buildPairingDeepLink, generateHostIdentity } from "@doriface/crypto";
import { JoinRefused } from "@doriface/mesh/join";
import {
  isJsonObject,
  type JsonValue,
  MESH_APPROVAL_DOC,
  MESH_OFFER_DOC,
  SOLO_JOINS_DOC,
  SOLO_JOINS_VERSION,
} from "@doriface/protocol";
import { describe, expect, test } from "bun:test";
import type { MemberTarget } from "../connection/settings.ts";
import { fingerprintOf } from "../pair/fragment.ts";
import { memoryStore } from "../storage/idb.ts";
import { loadBrowserIdentity } from "./identity.ts";
import { slotKeys } from "./identity-slots.ts";
import { joinedStore, meshFixture } from "./mesh-fixture.test-support.ts";
import { MembershipStore } from "./membership.ts";
import type { RosterContext } from "./roster-client.ts";
import { type DocCalls, type JoinWith, thisComputerTalk } from "./this-computer.ts";

const NOW = 1_800_000_000_000;
const CODE = "482 913";

/**
 * This computer's core as the desktop app reaches it over loopback: documents with versions, and a host that answers a
 * client offer request with an invite link of its own keys, as `serveMeshOffers` does.
 */
function thisComputer(initial: Readonly<Record<string, JsonValue>> = {}) {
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
  const written: { readonly name: string; readonly value: JsonValue }[] = [];
  const write = (name: string, value: JsonValue): void => {
    docs.set(name, { value, version: (docs.get(name)?.version ?? 0) + 1 });
    for (const watch of watchers) watch();
  };
  const calls: DocCalls = {
    get: async (name) => docs.get(name) ?? { value: null, version: 0 },
    async set(name, value, version) {
      if ((docs.get(name)?.version ?? 0) !== version) throw new Error("conflict");
      written.push({ name, value });
      write(name, value);
      const request = isJsonObject(value) && value["client"] === true ? value["request"] : undefined;
      if (name === MESH_OFFER_DOC && typeof request === "string") {
        write(MESH_OFFER_DOC, { request, link, expiresAt: NOW + 600_000 });
      }
    },
    until: (_names, read) =>
      new Promise((resolve, reject) => {
        const check = (): void =>
          void read().then((value) => {
            if (value === undefined) return false;
            watchers.delete(check);
            resolve(value);
            return true;
          }, reject);
        watchers.add(check);
        check();
      }),
  };
  /** The host showing a client's pending join with `code`, as its solo-joins document does while it is in no mesh. */
  const joiner = generateHostIdentity();
  const showPending = (code: string): void =>
    write(SOLO_JOINS_DOC, {
      v: SOLO_JOINS_VERSION,
      self: host.hostId,
      pending: [
        {
          nonce: "bm9uY2Utb2YtdGhpcy1qb2lu",
          name: "doriterm-desktop",
          hostId: joiner.hostId,
          fingerprint: fingerprintOf(joiner.noise.publicKey),
          expiresAt: new Date(NOW + 600_000).toISOString(),
          kind: "client",
          code,
        },
      ],
    });
  return { host, calls, docs, written, showPending };
}

async function contextOn(bundle: MembershipStore, storage = memoryStore()): Promise<RosterContext> {
  const identity = await loadBrowserIdentity(slotKeys(storage, ""), null);
  return { identity, bundle, source: { hostId: "", hostKey: "" }, name: "doriterm-desktop", action: "refresh" };
}

const noRefresh = async (): Promise<void> => {
  throw new Error("a device with no mesh is not refreshed");
};

describe("the desktop app on its own computer's host (#3069 follow-up)", () => {
  test("a device with no mesh joins on a client invite its own host opens, and approves its own join code there", async () => {
    const computer = thisComputer();
    const adopted: string[] = [];
    const joined: { readonly hostId: string; readonly confirmed: boolean }[] = [];
    const join: JoinWith = async (offer, _context, confirm) => {
      computer.showPending(CODE);
      joined.push({ hostId: offer.hostId, confirmed: await confirm(CODE) });
    };
    const talk = thisComputerTalk({
      calls: computer.calls,
      refresh: noRefresh,
      adopt: (hostId) => void adopted.push(hostId),
      join,
      now: () => NOW,
    });
    await talk({} as MemberTarget, await contextOn(new MembershipStore(memoryStore())));

    expect(computer.written.find((write) => write.name === MESH_OFFER_DOC)?.value).toMatchObject({ client: true });
    expect(joined).toEqual([{ hostId: computer.host.hostId, confirmed: true }]);
    expect(computer.docs.get(MESH_APPROVAL_DOC)?.value).toEqual({ approve: "bm9uY2Utb2YtdGhpcy1qb2lu", code: CODE });
    expect(adopted).toEqual([computer.host.hostId]);
  });

  test("an invite open for someone else on this computer is left alone: the device asks again later", async () => {
    const open = { request: "a-phone-being-added", link: "doriface://pair#x", expiresAt: NOW + 60_000 };
    const computer = thisComputer({ [MESH_OFFER_DOC]: open });
    let joins = 0;
    const talk = thisComputerTalk({
      calls: computer.calls,
      refresh: noRefresh,
      adopt: () => undefined,
      join: async () => void (joins += 1),
      now: () => NOW,
    });
    const attempt = talk({} as MemberTarget, await contextOn(new MembershipStore(memoryStore())));

    await expect(attempt).rejects.toBeInstanceOf(JoinRefused);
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
    const ownHost: MemberTarget = { hostId: self, hostName: "", hostKey: "", directUrl: "" };
    await talk(ownHost, await contextOn(bundle, storage));

    expect(refreshed.map((member) => member.hostId)).toEqual([self]);
    expect(refreshed[0]?.hostKey).not.toBe("");
    expect(adopted).toEqual([self]);
    expect(computer.written).toEqual([]);
  });
});
