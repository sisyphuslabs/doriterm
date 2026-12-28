import { afterEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { base64urlEncode, fingerprintOf } from "@doriface/crypto";
import { hashOf, parseRecord, signCard, signReadmit, signRecord } from "@doriface/mesh";
import { cardBodyFor } from "@doriface/mesh/join";
import { MAX_MESH_NOTICES } from "@doriface/protocol";
import * as fs from "node:fs";
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IDLE_MESH_HOOKS } from "../mesh/host-hooks.ts";
import { storedMeshStatus } from "../mesh/status-store.ts";
import { cardFor, machine, MeshFixture, noiseOf, signPubOf } from "../testing/mesh-history.ts";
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
    const admit = mesh.admit(f, a);
    const entries = mesh.store.joinLog.standing(new Date());
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    expect(entry).toMatchObject({
      id: hashOf(admit),
      hostId: a.identity.hostId,
      name: "a",
      admittedBy: f.identity.hostId,
      fingerprint: fingerprintOf(a.identity.noise.publicKey),
      seenAt: T0.toISOString(),
      until: new Date(T0.getTime() + NOTICE_MS).toISOString(),
    });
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

  test("a join and a leave stored in the same batch still record every admission and show it", () => {
    setSystemTime(T0);
    const dir = scratch();
    const f = machine("f");
    const a = machine("a");
    const x = machine("x");
    const y = machine("y");
    const mesh = new MeshFixture(dir, f);
    mesh.admit(f, a);
    const base = mesh.next(f, "admit");
    const admitX = signRecord({ ...base, subject: { card: cardFor(x, mesh.meshId, f) } }, f.identity.sign.secretKey);
    const admitY = signRecord(
      {
        ...base,
        n: base.n + 1,
        prev: [hashOf(admitX)],
        subject: { card: cardFor(y, mesh.meshId, f) },
      },
      f.identity.sign.secretKey,
    );
    const leave = signRecord(
      {
        v: 2,
        mesh: mesh.meshId,
        type: "revoke",
        by: signPubOf(f),
        n: base.n + 2,
        prev: [hashOf(admitY)],
        subject: { signPubs: [signPubOf(x), signPubOf(y)], reason: "leave" },
      },
      f.identity.sign.secretKey,
    );
    expect(mesh.store.merge([admitX, admitY, leave]).added).toHaveLength(3);
    expect(mesh.store.read()?.records.map(hashOf)).toContain(hashOf(admitX));
    const entries = mesh.store.joinLog
      .standing(T0)
      .filter((entry) => [hashOf(admitX), hashOf(admitY)].includes(entry.id));
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      id: hashOf(admitX),
      hostId: x.identity.hostId,
      name: "x",
      admittedBy: f.identity.hostId,
      fingerprint: fingerprintOf(x.identity.noise.publicKey),
      seenAt: T0.toISOString(),
      until: at(7 * DAY).toISOString(),
    });
    const status = storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS);
    expect(status?.notices).toEqual(expect.arrayContaining(entries));
    setSystemTime(at(DAY));
    mesh.store.merge([admitX, admitY, leave]);
    expect(
      mesh.store.joinLog.standing(at(DAY)).filter((entry) => entries.some((seen) => seen.id === entry.id)),
    ).toEqual(entries);
  });

  test("a member let in, one it let in, and the removal of both arrive at once: both joins are told", () => {
    setSystemTime(T0);
    const [dir, far] = [scratch(), scratch()];
    const [f, b, x] = [machine("f"), machine("b"), machine("x")];
    const there = new MeshFixture(far, f);
    // Another member's host, as it was before the three arrive.
    copyFileSync(join(far, "mesh.json"), join(dir, "mesh.json"));
    const here = reopens(dir, "me");
    there.admit(f, b);
    there.admit(b, x);
    there.revoke(f, b, x);
    here.merge(there.store.read()?.records ?? []);
    expect(here.authorizeIndex()?.isMemberHost(x.identity.hostId)).toBe(false);
    expect(here.joinLog.standing(T0).map((entry) => entry.name)).toEqual(["b", "x"]);
  });

  test("a join is told when the removal of the member that let it in is known here first", () => {
    setSystemTime(T0);
    const [f, b, x] = [machine("f"), machine("b"), machine("x")];
    const mesh = new MeshFixture(scratch(), f);
    mesh.admit(f, b);
    // b lets x in, and x leaves, before either has heard that f removed b.
    const letIn = mesh.next(b, "admit", { card: cardFor(x, mesh.meshId, b) });
    const admitX = signRecord(letIn, b.identity.sign.secretKey);
    const leaves = mesh.next(x, "revoke", { signPubs: [signPubOf(x)], reason: "leave" });
    const leaveX = signRecord({ ...leaves, prev: [hashOf(admitX)] }, x.identity.sign.secretKey);
    mesh.revoke(f, b);
    expect(mesh.store.merge([admitX, leaveX]).added).toHaveLength(2);
    expect(mesh.store.authorizeIndex()?.isMemberHost(x.identity.hostId)).toBe(false);
    const { notices } = storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS) ?? {};
    expect(notices?.map(({ id, admittedBy }) => [id, admittedBy])).toContainEqual([hashOf(admitX), b.identity.hostId]);
  });

  test("an admission signed with its signer's removal in view is told as no join, also when both arrive at once", () => {
    setSystemTime(T0);
    const [f, a, x] = [machine("f"), machine("a"), machine("x")];
    const mesh = new MeshFixture(scratch(), f);
    mesh.admit(f, a);
    const removes = mesh.next(f, "revoke", { signPubs: [signPubOf(a)], reason: "revoke" });
    const removal = signRecord(removes, f.identity.sign.secretKey);
    const late = mesh.next(a, "admit", { card: cardFor(x, mesh.meshId, a) });
    const admitX = signRecord({ ...late, prev: [hashOf(removal)] }, a.identity.sign.secretKey);
    expect(mesh.store.merge([removal, admitX]).added).toHaveLength(2);
    expect(mesh.store.joinLog.standing(T0).map(({ name }) => name)).toEqual(["a"]);
  });

  test("an admission by a member that was removed before lets nobody in and is told as no join", () => {
    setSystemTime(T0);
    const dir = scratch();
    const f = machine("f");
    const a = machine("a");
    const mesh = new MeshFixture(dir, f);
    mesh.admit(f, a);
    const base = mesh.next(f, "revoke");
    const removal = signRecord(
      { ...base, subject: { signPubs: [signPubOf(a)], reason: "revoke" } },
      f.identity.sign.secretKey,
    );
    expect(mesh.store.merge([removal]).added).toHaveLength(1);
    const x = machine("x");
    const late = mesh.next(a, "admit");
    const admitX = signRecord({ ...late, subject: { card: cardFor(x, mesh.meshId, a) } }, a.identity.sign.secretKey);
    const merged = mesh.store.merge([admitX]);
    // The record is kept, as every signed one; it only lets nobody in.
    expect(merged.added).toHaveLength(1);
    expect(mesh.store.authorizeIndex()?.isMemberHost(x.identity.hostId)).toBe(false);
    expect(mesh.store.joinLog.standing(T0).map((entry) => entry.name)).toEqual(["a"]);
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
    const broken = storedMeshStatus(store, f.identity, IDLE_MESH_HOOKS);
    expect(broken?.notices).toEqual([]);
    expect(broken?.noticesProblem).toBe("damaged");
    setSystemTime(T0);
    const b = machine("b");
    store.merge([signRecord(mesh.next(f, "admit", { card: cardFor(b, mesh.meshId, f) }), f.identity.sign.secretKey)]);
    expect(store.joinLog.standing(T0).map((entry) => entry.hostId)).toEqual([b.identity.hostId]);
    expect(storedMeshStatus(store, f.identity, IDLE_MESH_HOOKS)?.noticesProblem).toBe("damaged");
  });

  test.skipIf(process.platform === "win32")(
    "an unreadable join record is told in mesh status while the host keeps answering",
    () => {
      setSystemTime(T0);
      const dir = scratch();
      const f = machine("f");
      const a = machine("a");
      const mesh = new MeshFixture(dir, f);
      mesh.admit(f, a);
      const path = join(dir, "mesh-joins.json");
      chmodSync(path, 0o000);
      try {
        const status = storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS);
        expect(status?.notices).toEqual([]);
        expect(status?.noticesProblem).toBe("unreadable");
      } finally {
        chmodSync(path, 0o600);
      }
    },
  );

  test.skipIf(process.platform === "win32")(
    "a join and a removal in one batch are stored while the join record is unreadable, and the join is told when it reads again",
    () => {
      setSystemTime(T0);
      const dir = scratch();
      const f = machine("f");
      const a = machine("a");
      const x = machine("x");
      const mesh = new MeshFixture(dir, f);
      mesh.admit(f, a);
      const path = join(dir, "mesh-joins.json");
      chmodSync(path, 0o000);
      try {
        const base = mesh.next(f, "admit");
        const admitX = signRecord(
          { ...base, subject: { card: cardFor(x, mesh.meshId, f) } },
          f.identity.sign.secretKey,
        );
        const revokeA = signRecord(
          {
            v: 2,
            mesh: mesh.meshId,
            type: "revoke",
            by: signPubOf(f),
            n: base.n + 1,
            prev: [hashOf(admitX)],
            subject: { signPubs: [signPubOf(a)], reason: "revoke" },
          },
          f.identity.sign.secretKey,
        );
        expect(mesh.store.merge([admitX, revokeA]).added).toHaveLength(2);
        expect(mesh.store.authorizeIndex()?.isMemberHost(a.identity.hostId)).toBe(false);
        expect(mesh.store.authorizeIndex()?.isMemberHost(x.identity.hostId)).toBe(true);
        expect(storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS)?.noticesProblem).toBe("unreadable");
        expect(storedMeshStatus(reopens(dir, signPubOf(f)), f.identity, IDLE_MESH_HOOKS)?.noticesProblem).toBe(
          "unreadable",
        );
      } finally {
        chmodSync(path, 0o600);
      }
      const readable = storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS);
      expect(readable?.noticesProblem).toBe("damaged");
      expect(readable?.notices.some((notice) => notice.hostId === x.identity.hostId)).toBe(true);
      expect(storedMeshStatus(reopens(dir, signPubOf(f)), f.identity, IDLE_MESH_HOOKS)?.noticesProblem).toBe("damaged");
      setSystemTime(at(NOTICE_MS + DAY));
      expect(storedMeshStatus(reopens(dir, signPubOf(f)), f.identity, IDLE_MESH_HOOKS)?.noticesProblem).toBe("damaged");
    },
  );

  test("a join and a removal in one batch are stored when writing the join record fails, and the warning stands through a restart", () => {
    setSystemTime(T0);
    const dir = scratch();
    const f = machine("f");
    const a = machine("a");
    const x = machine("x");
    const mesh = new MeshFixture(dir, f);
    mesh.admit(f, a);
    const base = mesh.next(f, "admit");
    const admitX = signRecord({ ...base, subject: { card: cardFor(x, mesh.meshId, f) } }, f.identity.sign.secretKey);
    const revokeA = signRecord(
      {
        v: 2,
        mesh: mesh.meshId,
        type: "revoke",
        by: signPubOf(f),
        n: base.n + 1,
        prev: [hashOf(admitX)],
        subject: { signPubs: [signPubOf(a)], reason: "revoke" },
      },
      f.identity.sign.secretKey,
    );
    const original = fs.renameSync;
    const spy = spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(to) === join(dir, "mesh-joins.json")) throw new Error("disk full");
      original(from, to);
    });
    try {
      expect(mesh.store.merge([admitX, revokeA]).added).toHaveLength(2);
      expect(mesh.store.authorizeIndex()?.isMemberHost(a.identity.hostId)).toBe(false);
      expect(mesh.store.authorizeIndex()?.isMemberHost(x.identity.hostId)).toBe(true);
      const status = storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS);
      expect(status?.noticesProblem).toBe("damaged");
      expect(status?.notices.some((notice) => notice.hostId === x.identity.hostId)).toBe(true);
    } finally {
      spy.mockRestore();
    }
    expect(storedMeshStatus(reopens(dir, signPubOf(f)), f.identity, IDLE_MESH_HOOKS)?.noticesProblem).toBe("damaged");
    setSystemTime(at(NOTICE_MS + DAY));
    expect(storedMeshStatus(reopens(dir, signPubOf(f)), f.identity, IDLE_MESH_HOOKS)?.noticesProblem).toBe("damaged");
  });

  test.skipIf(process.platform === "win32")(
    "reading the status writes nothing, and a join that could not be recorded is recorded with the next one",
    () => {
      setSystemTime(T0);
      const dir = scratch();
      const [f, x, y] = [machine("f"), machine("x"), machine("y")];
      const mesh = new MeshFixture(dir, f);
      mesh.admit(f, machine("a"));
      const path = join(dir, "mesh-joins.json");
      chmodSync(path, 0o000);
      mesh.admit(f, x);
      chmodSync(path, 0o600);
      const files = () => ["mesh.json", "mesh-joins.json"].map((name) => readFileSync(join(dir, name), "utf8"));
      const before = files();
      const told = storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS);
      expect(told?.notices.map(({ name }) => name)).toEqual(["a", "x"]);
      expect(files()).toEqual(before);
      setSystemTime(at(DAY));
      mesh.admit(f, y);
      const recorded = reopens(dir, signPubOf(f)).joinLog.standing(at(DAY));
      expect(recorded.map(({ name, seenAt }) => [name, seenAt])).toEqual([
        ["a", T0.toISOString()],
        ["x", T0.toISOString()],
        ["y", at(DAY).toISOString()],
      ]);
    },
  );

  test.skipIf(process.platform === "win32")(
    "a restart and another change while the join record is unreadable do not end the warning",
    () => {
      setSystemTime(T0);
      const dir = scratch();
      const [f, a] = [machine("f"), machine("a")];
      const mesh = new MeshFixture(dir, f);
      mesh.admit(f, a);
      const path = join(dir, "mesh-joins.json");
      chmodSync(path, 0o000);
      mesh.admit(f, machine("x"));
      const restarted = reopens(dir, signPubOf(f));
      const removal = signRecord(
        { ...mesh.next(f, "revoke"), subject: { signPubs: [signPubOf(a)], reason: "revoke" } },
        f.identity.sign.secretKey,
      );
      expect(restarted.merge([removal]).added).toHaveLength(1);
      chmodSync(path, 0o600);
      const problem = (store: MeshStore) => storedMeshStatus(store, f.identity, IDLE_MESH_HOOKS)?.noticesProblem;
      expect([problem(restarted), problem(reopens(dir, signPubOf(f)))]).toEqual(["damaged", "damaged"]);
      setSystemTime(at(NOTICE_MS + DAY));
      expect(problem(restarted)).toBe("damaged");
    },
  );

  const SEEN = { at: T0.toISOString(), user: "me", terminal: "console" };

  test.each([
    ["deleted", (path: string) => rmSync(path)],
    ["emptied", (path: string) => writeFileSync(path, JSON.stringify({ version: 1, joins: [] }))],
    ["damaged", (path: string) => writeFileSync(path, "{not json")],
  ])(
    "a record that is %s warns until the owner confirms it, through restarts, further joins and 8 days",
    (_, spoil) => {
      setSystemTime(T0);
      const dir = scratch();
      const f = machine("f");
      const mesh = new MeshFixture(dir, f);
      mesh.admit(f, machine("a"));
      const told = () => {
        const status = storedMeshStatus(reopens(dir, signPubOf(f)), f.identity, IDLE_MESH_HOOKS);
        return [status?.noticesProblem, status?.notices.map(({ name }) => name), typeof status?.noticesLost];
      };
      expect(told()).toEqual([undefined, ["a"], "undefined"]);
      spoil(join(dir, "mesh-joins.json"));
      setSystemTime(at(60 * 60 * 1000));
      expect(told()).toEqual(["damaged", [], "string"]);
      mesh.admit(f, machine("b"));
      expect(told()).toEqual(["damaged", ["b"], "string"]);
      setSystemTime(at(8 * DAY));
      mesh.admit(f, machine("c"));
      expect(told()).toEqual(["damaged", ["c"], "string"]);
      const owner = reopens(dir, signPubOf(f));
      owner.confirmMissing(owner.lostJoins().lost ?? "", SEEN);
      expect(told()).toEqual([undefined, ["c"], "undefined"]);
      expect(JSON.parse(readFileSync(join(dir, "mesh.json"), "utf8")).joinsSeen).toEqual(SEEN);
      // The running host does not bring it back, and the next loss is another one.
      mesh.admit(f, machine("d"));
      expect(told()).toEqual([undefined, ["c", "d"], "undefined"]);
    },
  );

  test.skipIf(process.platform === "win32")(
    "a record that cannot be read while a join's days end keeps that join, so its loss is told after",
    () => {
      setSystemTime(T0);
      const dir = scratch();
      const f = machine("f");
      const mesh = new MeshFixture(dir, f);
      mesh.admit(f, machine("a"));
      const path = join(dir, "mesh-joins.json");
      chmodSync(path, 0o000);
      setSystemTime(at(8 * DAY));
      mesh.admit(f, machine("b"));
      chmodSync(path, 0o600);
      rmSync(path);
      mesh.admit(f, machine("c"));
      expect(storedMeshStatus(reopens(dir, signPubOf(f)), f.identity, IDLE_MESH_HOOKS)?.noticesProblem).toBe("damaged");
      expect(JSON.parse(readFileSync(join(dir, "mesh.json"), "utf8")).joins).toHaveLength(3);
    },
  );

  test("only the loss that was shown is confirmed, not one that came since", () => {
    setSystemTime(T0);
    const dir = scratch();
    const f = machine("f");
    const mesh = new MeshFixture(dir, f);
    mesh.admit(f, machine("a"));
    rmSync(join(dir, "mesh-joins.json"));
    const shown = mesh.store.lostJoins().lost ?? "";
    mesh.admit(f, machine("b"));
    rmSync(join(dir, "mesh-joins.json"));
    expect(() => mesh.store.confirmMissing(shown, SEEN)).toThrow("changed since");
    const now = mesh.store.lostJoins().lost ?? "";
    expect(now).not.toBe(shown);
    mesh.store.confirmMissing(now, SEEN);
    expect(mesh.store.lostJoins().lost).toBeUndefined();
  });

  test("another loss has another name, so a warning put away on a device shows again", () => {
    setSystemTime(T0);
    const dir = scratch();
    const f = machine("f");
    const mesh = new MeshFixture(dir, f);
    const lost = () => storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS)?.noticesLost;
    mesh.admit(f, machine("a"));
    rmSync(join(dir, "mesh-joins.json"));
    const first = lost();
    expect([first, lost()]).toEqual([expect.any(String), first]);
    mesh.admit(f, machine("b"));
    expect(lost()).toBe(first);
    rmSync(join(dir, "mesh-joins.json"));
    expect(lost()).not.toBe(first);
  });

  test("a join whose days are over is no loss, however many come after it", () => {
    setSystemTime(T0);
    const dir = scratch();
    const f = machine("f");
    const mesh = new MeshFixture(dir, f);
    const problem = () =>
      storedMeshStatus(reopens(dir, signPubOf(f)), f.identity, IDLE_MESH_HOOKS)?.noticesProblem ?? "none";
    const seen = ["a", "b", "c", "d"].map((name, index) => {
      setSystemTime(at(index * 5 * DAY));
      mesh.admit(f, machine(name));
      return problem();
    });
    setSystemTime(at(40 * DAY));
    expect([...seen, problem()]).toEqual(["none", "none", "none", "none", "none"]);
    // Both files let go of the old ones in the end.
    mesh.admit(f, machine("e"));
    mesh.admit(f, machine("g"));
    const kept = ["mesh.json", "mesh-joins.json"].map(
      (name) => JSON.parse(readFileSync(join(dir, name), "utf8")).joins.length,
    );
    expect(kept).toEqual([2, 2]);
  });

  test.each([
    ["an entry of another form", (joins: readonly unknown[]) => [...joins, { id: 7 }]],
    ["no list", () => "soon"],
  ])(
    "the list of told joins in mesh.json with %s warns until confirmed, and none from an older host does not",
    (_, spoil) => {
      setSystemTime(T0);
      const dir = scratch();
      const f = machine("f");
      const mesh = new MeshFixture(dir, f);
      mesh.admit(f, machine("a"));
      const path = join(dir, "mesh.json");
      const { joins, ...older } = JSON.parse(readFileSync(path, "utf8"));
      const problem = () =>
        storedMeshStatus(reopens(dir, signPubOf(f)), f.identity, IDLE_MESH_HOOKS)?.noticesProblem ?? "none";
      writeFileSync(path, JSON.stringify(older));
      expect(problem()).toBe("none");
      writeFileSync(path, JSON.stringify({ ...older, joins: spoil(joins) }));
      expect(problem()).toBe("damaged");
      mesh.admit(f, machine("b"));
      expect(problem()).toBe("damaged");
      const owner = reopens(dir, signPubOf(f));
      owner.confirmMissing(owner.lostJoins().lost ?? "", SEEN);
      expect(problem()).toBe("none");
    },
  );

  test("a join told before whose admission was never stored warns of nothing", () => {
    setSystemTime(T0);
    const dir = scratch();
    const f = machine("f");
    const mesh = new MeshFixture(dir, f);
    mesh.admit(f, machine("a"));
    const path = join(dir, "mesh.json");
    const file = JSON.parse(readFileSync(path, "utf8"));
    writeFileSync(path, JSON.stringify({ ...file, joins: [...file.joins, { ...file.joins[0], id: "never-stored" }] }));
    const status = storedMeshStatus(reopens(dir, signPubOf(f)), f.identity, IDLE_MESH_HOOKS);
    expect([status?.noticesProblem, status?.notices.length]).toEqual([undefined, 1]);
  });

  test.skipIf(process.platform === "win32")("a join learned while the record is unreadable is shown at once", () => {
    setSystemTime(T0);
    const dir = scratch();
    const f = machine("f");
    const mesh = new MeshFixture(dir, f);
    mesh.admit(f, machine("a"));
    const path = join(dir, "mesh-joins.json");
    chmodSync(path, 0o000);
    try {
      mesh.admit(f, machine("x"));
      const status = storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS);
      expect([status?.noticesProblem, status?.notices.map(({ name }) => name)]).toEqual(["unreadable", ["x"]]);
    } finally {
      chmodSync(path, 0o600);
    }
  });

  test.skipIf(process.platform === "win32")("a removal alone is stored while the join record is unreadable", () => {
    setSystemTime(T0);
    const dir = scratch();
    const f = machine("f");
    const a = machine("a");
    const mesh = new MeshFixture(dir, f);
    mesh.admit(f, a);
    const path = join(dir, "mesh-joins.json");
    chmodSync(path, 0o000);
    try {
      mesh.revoke(f, a);
      expect(mesh.store.authorizeIndex()?.isMemberHost(a.identity.hostId)).toBe(false);
      expect(storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS)?.noticesProblem).toBe("unreadable");
    } finally {
      chmodSync(path, 0o600);
    }
  });

  test("a removed and readmitted member gets a new notice, a rename keeps the notice name, and a revoke keeps it standing", () => {
    setSystemTime(T0);
    const dir = scratch();
    const f = machine("f");
    const a = machine("a");
    const mesh = new MeshFixture(dir, f);
    const firstAdmit = mesh.admit(f, a);
    const [first] = mesh.store.joinLog.standing(T0);
    if (first === undefined) throw new Error("no notice");
    expect(first.id).toBe(hashOf(firstAdmit));
    mesh.record(f, "name", { signPub: signPubOf(a), name: "laptop" });
    expect(mesh.store.joinLog.standing(T0)[0]).toEqual(first);
    setSystemTime(at(DAY));
    mesh.revoke(f, a);
    expect(storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS)?.notices).toEqual([first]);
    setSystemTime(at(2 * DAY));
    const secondAdmit = mesh.admit(f, a);
    const entries = mesh.store.joinLog.standing(at(2 * DAY));
    expect(entries).toHaveLength(2);
    expect(entries[1]).toMatchObject({
      id: hashOf(secondAdmit),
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

  test("a failed mesh.json write and a retry store one notice with its first days", () => {
    setSystemTime(T0);
    const dir = scratch();
    const f = machine("f");
    const a = machine("a");
    const mesh = new MeshFixture(dir, f);
    const admit = signRecord(mesh.next(f, "admit", { card: cardFor(a, mesh.meshId, f) }), f.identity.sign.secretKey);
    const original = fs.renameSync;
    let fail = true;
    const spy = spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (fail && String(to) === join(dir, "mesh.json")) {
        fail = false;
        throw new Error("mesh write failed");
      }
      original(from, to);
    });
    try {
      expect(() => mesh.store.merge([admit])).toThrow("mesh write failed");
    } finally {
      spy.mockRestore();
    }
    expect(mesh.store.read()?.records.map(hashOf)).not.toContain(hashOf(admit));
    expect(mesh.store.joinLog.standing(T0)).toHaveLength(1);
    setSystemTime(at(DAY));
    mesh.store.merge([admit]);
    expect(mesh.store.read()?.records.map(hashOf)).toContain(hashOf(admit));
    const entries = mesh.store.joinLog.standing(at(DAY));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      id: hashOf(admit),
      hostId: a.identity.hostId,
      seenAt: T0.toISOString(),
      until: at(7 * DAY).toISOString(),
    });
    expect(storedMeshStatus(mesh.store, f.identity, IDLE_MESH_HOOKS)?.notices).toEqual(entries);
  });

  test("a readmit whose mesh.json write failed shows no notice", () => {
    setSystemTime(T0);
    const dir = scratch();
    const holder = machine("studio");
    const old = machine("phone");
    const fresh = machine("restored");
    const mesh = new MeshFixture(dir, holder);
    const card = signCard(
      cardBodyFor(
        { ...old.identity, noisePub: old.identity.noise.publicKey },
        { name: old.name, hcId: "", devicePub: noiseOf(old) },
        { mesh: mesh.meshId, inviter: signPubOf(holder), kind: "client" },
      ),
      old.identity.sign.secretKey,
    );
    const admit = mesh.next(holder, "admit", { card });
    mesh.store.sign(holder.identity, (n, prev) => ({ ...admit, n, prev }));
    const records = mesh.store.read()?.records ?? [];
    const last = records.at(-1);
    if (last === undefined) throw new Error("no mesh record");
    const ineffective = signRecord(
      {
        v: 2,
        mesh: mesh.meshId,
        type: "admit",
        by: signPubOf(fresh),
        n: 1,
        prev: [hashOf(last)],
        subject: { card: cardFor(fresh, mesh.meshId, holder) },
      },
      fresh.identity.sign.secretKey,
    );
    const meshPath = join(dir, "mesh.json");
    const stored: Record<string, unknown> = JSON.parse(readFileSync(meshPath, "utf8"));
    delete stored["index"];
    stored["records"] = [...records, ineffective];
    writeFileSync(meshPath, JSON.stringify(stored));
    const fields = {
      old: signPubOf(old),
      signPub: signPubOf(fresh),
      noise: noiseOf(fresh),
      name: "phone",
      nonce: base64urlEncode(new Uint8Array(16).fill(9)),
      at: 1_795_747_200_000,
    };
    const proof = {
      ...fields,
      oldSig: signReadmit(mesh.meshId, fields, old.identity.sign.secretKey),
      newSig: signReadmit(mesh.meshId, fields, fresh.identity.sign.secretKey),
    };
    const original = fs.renameSync;
    let renames = 0;
    const spy = spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(to) === join(dir, "mesh.json") && ++renames === 2) throw new Error("mesh write failed");
      original(from, to);
    });
    try {
      expect(() =>
        mesh.store.sign(holder.identity, (n, prev) => ({
          v: 3,
          mesh: mesh.meshId,
          by: signPubOf(holder),
          n,
          prev,
          type: "readmit",
          subject: proof,
        })),
      ).toThrow("mesh write failed");
    } finally {
      spy.mockRestore();
    }
    expect(mesh.store.read()?.records.some((record) => parseRecord(record)?.type === "readmit")).toBe(false);
    const status = storedMeshStatus(mesh.store, holder.identity, IDLE_MESH_HOOKS);
    expect(status?.notices.some((notice) => notice.hostId === fresh.identity.hostId)).toBe(false);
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
