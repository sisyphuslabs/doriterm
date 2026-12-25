import { afterEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { fingerprintOf } from "@doriface/crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashOf, signRecord, ViewCache, viewOf } from "@doriface/mesh";
import { parseMeshStatus } from "@doriface/protocol";
import { machine, MeshFixture, signPubOf } from "../testing/mesh-history.ts";
import { planRevoke } from "./revoke-plan.ts";
import { IDLE_MESH_HOOKS } from "./host-hooks.ts";
import { meshStatus } from "./status.ts";
import { meshSourcesOf, recordFactsOf, storedMeshStatus } from "./status-store.ts";
import { writePrivateJson } from "../state/files.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A view cache that counts the engines built through it: a callee that builds its own engine adds none. */
class CountingCache extends ViewCache {
  engines = 0;
  override engineFor(records: Parameters<ViewCache["engineFor"]>[0]) {
    this.engines++;
    return super.engineFor(records);
  }
}

describe("mesh status and the revoke plan build every engine through the call's view cache", () => {
  test("one cache serves the view, every member's witness pool and the plan", () => {
    const dir = mkdtempSync(join(tmpdir(), "dh-status-cache-"));
    dirs.push(dir);
    const f = machine("f");
    const mesh = new MeshFixture(dir, f);
    const others = ["a", "b", "c", "d"].map(machine);
    for (const other of others) mesh.admit(f, other);
    for (const other of others) mesh.record(other, "ack");
    const file = mesh.store.read();
    if (file === undefined) throw new Error("no mesh");
    const cache = new CountingCache();
    const view = viewOf(file.records, cache);
    cache.engines = 0;
    const self = signPubOf(f);
    meshStatus(meshSourcesOf(file, recordFactsOf(file.records, self, cache), self, IDLE_MESH_HOOKS.live()), new Date());
    expect(cache.engines).toBeGreaterThan(0);
    cache.engines = 0;
    planRevoke(file.records, view, self, "a", true, cache);
    expect(cache.engines).toBeGreaterThan(0);
  });
});

const read = ({ f, mesh }: ReturnType<typeof meshAtF>) => {
  const status = storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS);
  if (status === undefined) throw new Error("no mesh");
  return status;
};
const names = (host: ReturnType<typeof meshAtF>) =>
  read(host)
    .members.map((member) => member.name)
    .toSorted();

describe("what a status keeps between reads (#4876)", () => {
  test("unchanged records are not evaluated again", () => {
    const host = meshAtF();
    const evaluated = spyOn(ViewCache.prototype, "engineFor");
    try {
      const first = read(host);
      expect(evaluated).toHaveBeenCalled();
      evaluated.mockClear();
      expect(read(host)).toEqual(first);
      expect(evaluated).not.toHaveBeenCalled();
    } finally {
      evaluated.mockRestore();
    }
  });

  test("a changed record shows at the next read: a new member, then its new name", () => {
    const host = meshAtF();
    const c = machine("c");
    expect(names(host)).toEqual(["a", "b", "f"]);
    host.mesh.admit(host.f, c);
    expect(names(host)).toEqual(["a", "b", "c", "f"]);
    host.mesh.record(host.f, "name", { signPub: signPubOf(c), name: "desk" });
    expect(names(host)).toEqual(["a", "b", "desk", "f"]);
  });

  test("a revoked member is no member at the next read, and its revoke is named", () => {
    const host = meshAtF();
    expect(names(host)).toEqual(["a", "b", "f"]);
    host.mesh.revoke(host.f, host.b);
    expect(names(host)).toEqual(["a", "f"]);
    expect(read(host).revoked.map((entry) => entry.hostId)).toEqual([host.b.identity.hostId]);
  });

  test("what expires still expires while the records stay the same", () => {
    const host = meshAtF();
    const path = join(host.dir, "mesh.json");
    const seenAt = "2026-11-02T12:00:00.000Z";
    const file: unknown = JSON.parse(readFileSync(path, "utf8"));
    writeFileSync(path, JSON.stringify(Object.assign({}, file, { readOnlyUntil: "2026-11-04T12:00:00.000Z" })));
    writePrivateJson(join(host.dir, "mesh-joins.json"), {
      version: 1,
      joins: [
        {
          id: hashOf(host.mesh.store.read()?.records.at(-1) ?? { body: "", sig: "" }),
          hostId: host.b.identity.hostId,
          name: "b",
          admittedBy: host.f.identity.hostId,
          fingerprint: fingerprintOf(host.b.identity.noise.publicKey),
          seenAt,
          until: "2026-11-09T12:00:00.000Z",
        },
      ],
    });
    const shown = () => {
      const { notices, stuck } = read(host);
      return { notices: notices.length, readOnly: stuck.some((reason) => reason.kind === "read_only") };
    };
    try {
      setSystemTime(new Date("2026-11-03T12:00:00.000Z"));
      expect(shown()).toEqual({ notices: 1, readOnly: true });
      setSystemTime(new Date("2026-11-05T12:00:00.000Z"));
      expect(shown()).toEqual({ notices: 1, readOnly: false });
      setSystemTime(new Date("2026-11-10T12:00:00.000Z"));
      expect(shown()).toEqual({ notices: 0, readOnly: false });
    } finally {
      setSystemTime();
    }
  });
});

function meshAtF() {
  const dir = mkdtempSync(join(tmpdir(), "dh-status-read-"));
  dirs.push(dir);
  const f = machine("f"),
    a = machine("a"),
    b = machine("b");
  const mesh = new MeshFixture(dir, f);
  mesh.admit(f, a);
  mesh.admit(f, b);
  return { f, a, b, mesh, dir };
}
const readable = (status: unknown) => parseMeshStatus(JSON.parse(JSON.stringify(status)));

describe("the stored status is always one the status parser reads (contract v1.5 mesh status)", () => {
  test("a revoke whose display time is not an ISO instant shows no time instead of an unreadable status", () => {
    const { f, b, mesh } = meshAtF();
    const body = { ...mesh.next(f, "revoke", { signPubs: [signPubOf(b)], reason: "revoke" }), at: "yesterday" };
    mesh.store.merge([signRecord(body, f.identity.sign.secretKey)]);
    const status = readable(storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS));
    expect(status?.revoked.map((entry) => entry.at)).toEqual([null]);
  });

  test("a host its own view no longer holds lists only its view's members, and says it is possibly revoked", () => {
    const { f, a, b, mesh } = meshAtF();
    mesh.revoke(a, f);
    const status = readable(storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS));
    expect(status?.members.map((member) => member.hostId).toSorted()).toEqual(
      [a.identity.hostId, b.identity.hostId].toSorted(),
    );
    expect(status?.stuck).toContainEqual({ kind: "possibly_revoked" });
  });
});

/** f admits x then y, neither acks, f revokes both in one record; x and y then backdate revokes from their admissions. */
function twoCulprits(yNamesX: boolean) {
  const dir = mkdtempSync(join(tmpdir(), "dh-status-two-culprits-"));
  dirs.push(dir);
  const f = machine("f"),
    x = machine("x"),
    y = machine("y");
  const mesh = new MeshFixture(dir, f);
  const xAdmitted = mesh.admit(f, x);
  const yAdmitted = mesh.admit(f, y);
  mesh.revoke(f, x, y);
  const backdate = (by: typeof x, after: typeof xAdmitted, subjects: readonly (typeof x)[]) =>
    signRecord(
      {
        v: 2,
        mesh: mesh.meshId,
        type: "revoke",
        by: signPubOf(by),
        n: 1,
        prev: [hashOf(after)],
        subject: { signPubs: subjects.map(signPubOf), reason: "revoke" },
      },
      by.identity.sign.secretKey,
    );
  mesh.store.merge([backdate(x, xAdmitted, [f]), backdate(y, yAdmitted, yNamesX ? [f, x] : [f])]);
  const status = readable(storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS));
  return { f, x, y, status };
}

describe("design 3.7: a host removed by an undecidable revoke says so", () => {
  test("N = 2: f revokes a, and a's backdated revoke of f stands 0:0; f's status names a and stays readable", () => {
    const dir = mkdtempSync(join(tmpdir(), "dh-status-fail-closed-"));
    dirs.push(dir);
    const f = machine("f"),
      a = machine("a");
    const mesh = new MeshFixture(dir, f);
    const admitted = mesh.admit(f, a);
    mesh.revoke(f, a);
    const backdated = signRecord(
      {
        v: 2,
        mesh: mesh.meshId,
        type: "revoke",
        by: signPubOf(a),
        n: 1,
        prev: [hashOf(admitted)],
        subject: { signPubs: [signPubOf(f)], reason: "revoke" },
      },
      a.identity.sign.secretKey,
    );
    mesh.store.merge([backdated]);
    const status = readable(storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS));
    expect(status?.stuck).toContainEqual({ kind: "removed_undecidable" });
    expect(status?.removed).toEqual([
      { members: [{ hostId: f.identity.hostId, name: "f" }], revokedKey: { hostId: a.identity.hostId, name: "a" } },
    ]);
  });

  test.each([
    ["y names f only", false],
    ["y names f and x", true],
  ])("two revoked keys each remove f at 0:0 (%s): both are named, and f is removed by each", (_, yNamesX) => {
    const { f, x, y, status } = twoCulprits(yNamesX);
    expect(status?.stuck).toContainEqual({ kind: "removed_undecidable" });
    const culprits = (status?.removed ?? []).filter((fact) => fact.members.some((m) => m.hostId === f.identity.hostId));
    expect(culprits.map((fact) => fact.revokedKey.hostId).toSorted()).toEqual(
      [x.identity.hostId, y.identity.hostId].toSorted(),
    );
    expect((status?.removed ?? []).some((fact) => fact.revokedKey.hostId === f.identity.hostId)).toBe(false);
  });
});
