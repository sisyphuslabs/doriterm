import { buildPairingDeepLink, fingerprintOf, generateHostIdentity } from "@doriface/crypto";
import { meshStatus } from "@doriface/host";
import { meshFixture as hostMesh } from "@doriface/host/testing";
import { JoinRefused } from "@doriface/mesh/join";
import {
  isJsonObject,
  type JsonValue,
  MESH_APPROVAL_DOC,
  MESH_OFFER_DOC,
  MESH_STATUS_DOC,
  type MeshPendingJoin,
} from "@doriface/protocol";
import type { MemberTarget } from "../connection/settings.ts";
import { memoryStore } from "../storage/idb.ts";
import { loadBrowserIdentity } from "./identity.ts";
import { slotKeys } from "./identity-slots.ts";
import type { MembershipStore } from "./membership.ts";
import type { RosterContext } from "./roster-client.ts";
import { type DocCalls, type JoinWith, type OwnJoin, ownJoinOf, thisComputerTalk } from "./this-computer.ts";

export const NOW = 1_800_000_000_000;
export const CODE = "482 913";
export const OWN_NONCE = "b3duLWpvaW4tb2YtdGhpcy1kZXZpY2U";
/** This computer's host's own mesh status, with its relay uplink in `state`: the self-join dials only once it is up. */
export const statusWith = (state: "up" | "reconnecting", pending: readonly MeshPendingJoin[] = []): JsonValue => ({
  ...meshStatus(hostMesh(new Date(NOW)).sources, new Date(NOW)),
  pending,
  uplink: {
    state,
    since: new Date(NOW).toISOString(),
    reason: state === "up" ? null : "4408: no answer from the relay",
  },
});
export const NOBODY: MemberTarget = { hostId: "", hostName: "", hostKey: "", directUrl: "" };

export const pendingOf = (join: Omit<MeshPendingJoin, "name" | "expiresAt" | "kind">): MeshPendingJoin => ({
  ...join,
  name: "a-device",
  expiresAt: new Date(NOW + 600_000).toISOString(),
  kind: "client",
});

/** Another device's join waiting on the same host, with the same code as this device's: only its key and id differ. */
export function anotherJoin(): MeshPendingJoin {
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
 * join whose code matches (`CODE` for one it lists without its code), gone otherwise. `expire()` ends every wait the way its deadline would.
 */
export function thisComputer(initial: Readonly<Record<string, JsonValue>> = {}, offer: "link" | "expired" = "link") {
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
    Object.entries({ [MESH_STATUS_DOC]: statusWith("up"), ...initial }).map(([name, value]) => [
      name,
      { value, version: 1 },
    ]),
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
    const held = pending.find((join) => join.nonce === nonce && (join.code ?? CODE) === value["code"]);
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
  /** The host listing `joins` as pending in its mesh status, as a host in a mesh publishes them. */
  const show = (...joins: readonly MeshPendingJoin[]): void => {
    pending = joins;
    write(MESH_STATUS_DOC, statusWith("up", joins));
  };
  const expire = (): void => {
    for (const deadline of deadlines) deadline();
    deadlines.clear();
  };
  return { host, calls, docs, written, write, approved, show, expire, pending: () => pending };
}

export async function contextOn(bundle: MembershipStore, storage = memoryStore()): Promise<RosterContext> {
  const identity = await loadBrowserIdentity(slotKeys(storage, ""), null);
  return { identity, bundle, source: { hostId: "", hostKey: "" }, name: "doriterm-desktop", action: "refresh" };
}

/** A join the host denied, as the joiner hears it on the wire. */
export const denied: JoinWith = async () => {
  throw new JoinRefused("the join was denied on the inviting member");
};

export const noRefresh = async (): Promise<void> => {
  throw new Error("a device with no mesh is not refreshed");
};

/** A join that shows `listed(own)` as the host's pending joins, then answers its code as this device's join would. */
export function joinShowing(
  computer: ReturnType<typeof thisComputer>,
  listed: (own: OwnJoin) => readonly MeshPendingJoin[],
) {
  const confirmed: boolean[] = [];
  const join: JoinWith = async (_offer, context, confirm) => {
    computer.show(...listed(ownJoinOf(context, CODE, OWN_NONCE)));
    confirmed.push(await confirm(CODE, OWN_NONCE));
  };
  return { join, confirmed };
}

export const talkOn = (computer: ReturnType<typeof thisComputer>, join: JoinWith, adopted: string[] = []) =>
  thisComputerTalk({
    calls: computer.calls,
    refresh: noRefresh,
    adopt: (id) => void adopted.push(id),
    join,
    now: () => NOW,
  });
