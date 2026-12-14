import type { HcConnection } from "@doriface/client";
import { base64urlEncode, generateHostIdentity } from "@doriface/crypto";
import { hashOf, meshIdOf, recordsHead, signCard, signRecord, type Signed } from "@doriface/mesh";
import { describe, expect, test } from "bun:test";
import type { MemberEntry } from "../connection/mesh-connections.ts";
import { memoryStore } from "../storage/idb.ts";
import { MembershipStore } from "./membership.ts";
import { type FollowDeps, followMeshHeads } from "./roster-follow.ts";

type Identity = ReturnType<typeof generateHostIdentity>;
const pub = (who: Identity) => base64urlEncode(who.sign.publicKey);
const noise = (who: Identity) => base64urlEncode(who.noise.publicKey);

/** A real signed mesh founded by machine `a`, which admits machine `b` and two browsers, and admits more on demand. */
function signedMesh() {
  const a = generateHostIdentity();
  const card = (who: Identity, name: string, mesh: string, inviter: string, client = false) =>
    signCard(
      {
        v: 2,
        kind: client ? "client" : "machine",
        hostId: who.hostId,
        signPub: pub(who),
        noisePub: noise(who),
        devicePub: noise(who),
        name,
        hcId: client ? "" : "core",
        mesh,
        inviter,
        nonce: base64urlEncode(crypto.getRandomValues(new Uint8Array(16))),
      },
      who.sign.secretKey,
    );
  const found = signRecord(
    { v: 2, mesh: "-", type: "found", by: pub(a), n: 1, prev: [], subject: { card: card(a, "alpha", "-", "-") } },
    a.sign.secretKey,
  );
  const mesh = meshIdOf(found);
  const records: Signed[] = [found];
  const admit = (name: string, client = false, who: Identity = generateHostIdentity()) => {
    const last = records.at(-1);
    if (last === undefined) throw new Error("the mesh needs its found record");
    const n = records.length + 1;
    const subject = { card: card(who, name, mesh, pub(a), client) };
    const record = signRecord(
      { v: 2, mesh, type: "admit", by: pub(a), n, prev: [hashOf(last)], subject },
      a.sign.secretKey,
    );
    records.push(record);
    return { who, record };
  };
  admit("beta");
  const phones = [admit("phone", true).who, admit("laptop-browser", true).who];
  return { mesh, records, admit, phones, anchor: { mesh, inviter: pub(a), hostId: a.hostId, hostKey: noise(a) } };
}

type Mesh = ReturnType<typeof signedMesh>;

/** Machine `a` as clients see it: the records it holds, and its status listeners, called when it publishes. */
function machine(mesh: Mesh, records: readonly Signed[] = mesh.records) {
  let held = [...records];
  const listeners = new Set<() => void>();
  return {
    hold: (next: readonly Signed[]) => void (held = [...next]),
    records: () => held,
    publish: () => {
      for (const heard of listeners) heard();
    },
    listen: (heard: () => void) => {
      listeners.add(heard);
      return () => void listeners.delete(heard);
    },
  };
}

type Machine = ReturnType<typeof machine>;

/** One browser of the mesh with its own storage and its own session to machine `a`, open or not. */
async function browser(mesh: Mesh, who: Identity, host: Machine, open = true) {
  const store = new MembershipStore(memoryStore(), { signPub: pub(who), devicePub: noise(who) });
  await store.enroll();
  await store.accept(mesh.records, mesh.anchor);
  const connection = {} as unknown as HcConnection;
  const entry = (): MemberEntry => ({
    target: { hostId: mesh.anchor.hostId, hostName: "alpha", hostKey: mesh.anchor.hostKey, directUrl: "" },
    state: open ? { phase: "open", connection, path: "relay" } : { phase: "connecting", attempt: 0, stale: null },
  });
  const listeners = new Set<() => void>();
  let refreshes = 0;
  const deps: FollowDeps = {
    entries: () => [entry()],
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    shown: () => (open ? connection : undefined),
    onStatus: (_connection, heard) => host.listen(heard),
    status: async () => ({ meshId: mesh.mesh, records: recordsHead(host.records()) }),
    bundle: () => store,
    refresh: async () => {
      refreshes += 1;
      await store.refresh(host.records(), mesh.anchor);
    },
  };
  const stop = followMeshHeads(deps);
  return {
    store,
    stop,
    refreshes: () => refreshes,
    open: () => {
      open = true;
      for (const listener of listeners) listener();
    },
  };
}

/** Flushes chained microtasks deterministically without real timers. */
async function flush(count = 6): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- flush chained microtasks deterministically
    await Promise.resolve();
  }
}

/** Settles once `store` lists `hostId` among its machines; fails the test after a bound instead of hanging it. */
function lists(store: MembershipStore, hostId: string): Promise<void> {
  const has = () => store.snapshot().machines.some((member) => member.hostId === hostId);
  if (has()) return Promise.resolve();
  const seen = Promise.withResolvers<void>();
  const stop = store.subscribe(() => (has() ? seen.resolve() : undefined));
  const bound = setTimeout(() => seen.reject(new Error(`${hostId} never listed`)), 2_000);
  return seen.promise.finally(() => {
    stop();
    clearTimeout(bound);
  });
}

describe("a held mesh follows its machines' record set (#3271)", () => {
  test("two browsers each list a machine that joins, on the session they already have", async () => {
    const mesh = signedMesh();
    const host = machine(mesh);
    const [first, second] = mesh.phones;
    if (first === undefined || second === undefined) throw new Error("two browsers");
    const phone = await browser(mesh, first, host);
    const laptop = await browser(mesh, second, host);
    const { who } = mesh.admit("gamma");
    host.hold(mesh.records);
    host.publish();
    await Promise.all([lists(phone.store, who.hostId), lists(laptop.store, who.hostId)]);
    expect([phone.refreshes(), laptop.refreshes()]).toEqual([1, 1]);
    phone.stop();
    laptop.stop();
  });

  test("a browser whose session was down during the join lists the machine once its session opens", async () => {
    const mesh = signedMesh();
    const host = machine(mesh);
    const [first] = mesh.phones;
    if (first === undefined) throw new Error("a browser");
    const away = await browser(mesh, first, host, false);
    const { who } = mesh.admit("gamma");
    host.hold(mesh.records);
    host.publish();
    expect(away.store.snapshot().machines.some((member) => member.hostId === who.hostId)).toBe(false);
    away.open();
    await lists(away.store, who.hostId);
    away.stop();
  });

  test("a machine behind the browser is asked once per record set it publishes, not on every publish", async () => {
    const mesh = signedMesh();
    const [first] = mesh.phones;
    if (first === undefined) throw new Error("a browser");
    const behind = [...mesh.records];
    mesh.admit("gamma");
    const host = machine(mesh, behind);
    const phone = await browser(mesh, first, host);
    host.publish();
    host.publish();
    host.publish();
    const { who, record } = mesh.admit("delta");
    host.hold([...behind, record]);
    host.publish();
    await lists(phone.store, who.hostId);
    expect(phone.refreshes()).toBe(2);
    phone.stop();
  });

  test("an online peer reporting another member present signals peerOnline on the offline-to-online edge", async () => {
    const mesh = signedMesh();
    const host = machine(mesh);
    const [first] = mesh.phones;
    if (first === undefined) throw new Error("a browser");
    const store = new MembershipStore(memoryStore(), { signPub: pub(first), devicePub: noise(first) });
    await store.enroll();
    await store.accept(mesh.records, mesh.anchor);
    const beta = store.snapshot().machines.find((entry) => entry.hostId !== mesh.anchor.hostId);
    if (beta === undefined) throw new Error("expected beta member");
    const connection = {} as unknown as HcConnection;
    const entry: MemberEntry = {
      target: { hostId: mesh.anchor.hostId, hostName: "alpha", hostKey: mesh.anchor.hostKey, directUrl: "" },
      state: { phase: "open", connection, path: "relay" },
    };
    let betaPresent = false;
    const signaled: string[] = [];
    const stop = followMeshHeads({
      entries: () => [entry],
      subscribe: () => () => undefined,
      shown: () => connection,
      onStatus: (_connection, heard) => host.listen(heard),
      status: async () => ({
        meshId: mesh.mesh,
        records: recordsHead(host.records()),
        members: [
          {
            hostId: beta.hostId,
            name: "beta",
            localName: "beta",
            fingerprint: null,
            admittedBy: null,
            overCap: false,
            line: betaPresent ? "connected" : "unreachable",
            lineReason: null,
            helloCoreId: null,
            replacedMachine: null,
            presence: betaPresent,
            lastSync: null,
            owed: 0,
            gate: null,
            witnessPool: [],
            witnessAsk: null,
            unreachableSince: null,
            revokeSuggested: false,
          },
        ],
      }),
      bundle: () => store,
      refresh: async () => undefined,
      peerOnline: (hostId) => signaled.push(hostId),
    });
    try {
      await flush();
      expect(signaled).toEqual([]);

      // Transition to present fires once; repeated publishes while still present do not spam.
      betaPresent = true;
      host.publish();
      await flush();
      host.publish();
      await flush();
      expect(signaled).toEqual([beta.hostId]);

      // Going offline and returning re-arms the edge trigger.
      betaPresent = false;
      host.publish();
      await flush();
      betaPresent = true;
      host.publish();
      await flush();
      expect(signaled).toEqual([beta.hostId, beta.hostId]);
    } finally {
      stop();
    }
  });
});
