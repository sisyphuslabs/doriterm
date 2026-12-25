import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { fingerprintOf } from "@doriface/crypto";
import { signRecord } from "@doriface/mesh";
import { MAX_MESH_NOTICES } from "@doriface/protocol";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IDLE_MESH_HOOKS } from "../mesh/host-hooks.ts";
import { storedMeshStatus } from "../mesh/status-store.ts";
import { cardFor, machine, MeshFixture, signPubOf } from "../testing/mesh-history.ts";
import { NOTICE_MS } from "./join-log.ts";
import { MeshStore } from "./mesh.ts";

const dirs: string[] = [];
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "dh-mesh-notices-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  setSystemTime();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const T0 = new Date("2026-11-03T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const at = (ms: number): Date => new Date(T0.getTime() + ms);

function reopens(dir: string, self: string): MeshStore {
  return new MeshStore(dir, { log: () => {}, durable: false, self });
}

describe("a successful join is recorded in the host's own record", () => {
  test("an admission this host stores adds one entry with the fields at the join, and status shows it", () => {
    setSystemTime(T0);
    const dir = scratch();
    const f = machine("f");
    const a = machine("a");
    const mesh = new MeshFixture(dir, f);
    mesh.admit(f, a);
    const entries = mesh.store.joinLog.standing(new Date());
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    expect(entry).toMatchObject({
      hostId: a.identity.hostId,
      name: "a",
      admittedBy: f.identity.hostId,
      fingerprint: fingerprintOf(a.identity.noise.publicKey),
      seenAt: T0.toISOString(),
      until: new Date(T0.getTime() + NOTICE_MS).toISOString(),
    });
    expect(entry?.id).toMatch(/^[0-9a-f-]{36}$/);
    const status = storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS);
    expect(status?.notices).toEqual(entries);
  });

  test("a join learned by a sync is recorded when this host first stores it, and a later sync keeps it", () => {
    setSystemTime(T0);
    const dir = scratch();
    const a = machine("a");
    const b = machine("b");
    const mesh = new MeshFixture(dir, a);
    mesh.admit(a, b);
    rmSync(join(dir, "mesh-joins.json"), { force: true });
    setSystemTime(at(2 * DAY));
    const c = machine("c");
    const admit = signRecord(mesh.next(a, "admit", { card: cardFor(c, mesh.meshId, a) }), a.identity.sign.secretKey);
    const store = reopens(dir, signPubOf(a));
    store.merge([admit]);
    const first = store.joinLog.standing(at(2 * DAY));
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      hostId: c.identity.hostId,
      name: "c",
      admittedBy: a.identity.hostId,
      seenAt: at(2 * DAY).toISOString(),
      until: at(9 * DAY).toISOString(),
    });
    setSystemTime(at(3 * DAY));
    store.merge([admit]);
    const after = reopens(dir, signPubOf(a)).joinLog.standing(at(3 * DAY));
    expect(after).toEqual(first);
  });

  test("a restart keeps the days as they were, and another sync does not start them again", () => {
    setSystemTime(T0);
    const dir = scratch();
    const f = machine("f");
    const a = machine("a");
    const mesh = new MeshFixture(dir, f);
    mesh.admit(f, a);
    const before = mesh.store.joinLog.standing(at(0));
    setSystemTime(at(DAY));
    const restarted = reopens(dir, signPubOf(f));
    restarted.merge([signRecord(mesh.next(f, "ack"), f.identity.sign.secretKey)]);
    expect(restarted.joinLog.standing(at(DAY))).toEqual(before);
    expect(before[0]?.until).toBe(at(7 * DAY).toISOString());
  });

  test("a first welcome with older members adds no entries", () => {
    const dir = scratch();
    const a = machine("a");
    const b = machine("b");
    const c = machine("c");
    const mesh = new MeshFixture(dir, a);
    mesh.admit(a, b);
    mesh.admit(a, c);
    const joinerDir = scratch();
    const joiner = reopens(joinerDir, signPubOf(b));
    expect(joiner.adopt(mesh.store.read()?.records ?? [], b.identity)).toBe(true);
    expect(joiner.joinLog.standing(new Date())).toEqual([]);
    expect(storedMeshStatus(joiner, b.identity, IDLE_MESH_HOOKS)?.notices).toEqual([]);
  });

  test("a host updating with existing members announces nobody; a join stored later is announced", () => {
    const dir = scratch();
    const f = machine("f");
    const a = machine("a");
    const b = machine("b");
    const mesh = new MeshFixture(dir, f);
    mesh.admit(f, a);
    mesh.admit(f, b);
    rmSync(join(dir, "mesh-joins.json"), { force: true });
    const updated = reopens(dir, signPubOf(f));
    expect(updated.joinLog.standing(new Date())).toEqual([]);
    expect(storedMeshStatus(updated, f.identity, IDLE_MESH_HOOKS)?.notices).toEqual([]);
    setSystemTime(T0);
    const c = machine("c");
    const admit = signRecord(mesh.next(f, "admit", { card: cardFor(c, mesh.meshId, f) }), f.identity.sign.secretKey);
    updated.merge([admit]);
    expect(updated.joinLog.standing(T0).map((entry) => entry.hostId)).toEqual([c.identity.hostId]);
  });

  test("a joiner's own new admission is not recorded for itself", () => {
    setSystemTime(T0);
    const a = machine("a");
    const b = machine("b");
    const mesh = new MeshFixture(scratch(), a);
    mesh.admit(a, b);
    const before = mesh.store.read()?.records ?? [];
    const joiner = reopens(scratch(), signPubOf(b));
    expect(joiner.adopt(before, b.identity)).toBe(true);
    setSystemTime(at(DAY));
    mesh.revoke(a, b);
    mesh.admit(a, b);
    const added = (mesh.store.read()?.records ?? []).slice(before.length);
    joiner.merge(added);
    expect(joiner.joinLog.standing(at(DAY))).toEqual([]);
  });

  test("a corrupt join record neither stops status nor announces existing members, and a later join is recorded", () => {
    const dir = scratch();
    const f = machine("f");
    const a = machine("a");
    const mesh = new MeshFixture(dir, f);
    mesh.admit(f, a);
    rmSync(join(dir, "mesh-joins.json"), { force: true });
    writeFileSync(join(dir, "mesh-joins.json"), "{not json");
    const store = reopens(dir, signPubOf(f));
    expect(storedMeshStatus(store, f.identity, IDLE_MESH_HOOKS)?.notices).toEqual([]);
    setSystemTime(T0);
    const b = machine("b");
    store.merge([signRecord(mesh.next(f, "admit", { card: cardFor(b, mesh.meshId, f) }), f.identity.sign.secretKey)]);
    expect(store.joinLog.standing(T0).map((entry) => entry.hostId)).toEqual([b.identity.hostId]);
  });

  test("a removed and readmitted member gets a new notice, a rename keeps the notice name, and a revoke keeps it standing", () => {
    setSystemTime(T0);
    const dir = scratch();
    const f = machine("f");
    const a = machine("a");
    const mesh = new MeshFixture(dir, f);
    mesh.admit(f, a);
    const [first] = mesh.store.joinLog.standing(T0);
    if (first === undefined) throw new Error("no notice");
    mesh.record(f, "name", { signPub: signPubOf(a), name: "laptop" });
    expect(mesh.store.joinLog.standing(T0)[0]).toEqual(first);
    setSystemTime(at(DAY));
    mesh.revoke(f, a);
    expect(storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS)?.notices).toEqual([first]);
    setSystemTime(at(2 * DAY));
    mesh.admit(f, a);
    const entries = mesh.store.joinLog.standing(at(2 * DAY));
    expect(entries).toHaveLength(2);
    expect(entries[1]).toMatchObject({
      hostId: a.identity.hostId,
      name: "a",
      admittedBy: f.identity.hostId,
      seenAt: at(2 * DAY).toISOString(),
    });
    expect(entries[1]?.id).not.toBe(first.id);
    expect(storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS)?.notices).toHaveLength(2);
  });

  test("records another mesh member syncs that rename or revoke the joiner cannot hide or change its notice", () => {
    setSystemTime(T0);
    const dir = scratch();
    const f = machine("f");
    const a = machine("a");
    const b = machine("b");
    const mesh = new MeshFixture(dir, f);
    mesh.admit(f, a);
    mesh.admit(f, b);
    const notice = mesh.store.joinLog.standing(T0).find((entry) => entry.hostId === b.identity.hostId);
    if (notice === undefined) throw new Error("no notice for b");
    mesh.record(a, "name", { signPub: signPubOf(b), name: "laptop" });
    mesh.revoke(f, b);
    expect(mesh.store.joinLog.standing(T0).find((entry) => entry.hostId === b.identity.hostId)).toEqual(notice);
    expect(storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS)?.notices).toContainEqual(notice);
  });

  test("the status document carries at most the newest standing notices, while the record keeps every join", () => {
    setSystemTime(T0);
    const dir = scratch();
    const f = machine("f");
    const mesh = new MeshFixture(dir, f);
    const joiners = Array.from({ length: MAX_MESH_NOTICES + 5 }, (_, index) => machine(`box-${index}`));
    mesh.admitAll(f, joiners);
    expect(mesh.store.joinLog.standing(T0)).toHaveLength(joiners.length);
    const status = storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS);
    expect(status?.notices).toHaveLength(MAX_MESH_NOTICES);
    expect(status?.notices.map((entry) => entry.hostId)).toEqual(
      joiners.slice(-MAX_MESH_NOTICES).map((joiner) => joiner.identity.hostId),
    );
  });
});
