import { describe, expect, test } from "bun:test";
import type { JsonValue } from "@doriface/protocol";
import { contextOf, MESH, testDevice } from "../../../../packages/vault/src/testing.ts";
import { memoryStore } from "../storage/idb.ts";
import { MeshVault, type MeshVaultDeps, SONIOX_ENTRY } from "./mesh-vault.ts";
import type { VaultReplica } from "./vault-sync.ts";

function machine(): VaultReplica & { readonly empty: () => void; readonly text: () => string } {
  let held: { value: JsonValue; version: number } = { value: null, version: 0 };
  return {
    text: () => JSON.stringify(held.value),
    empty: () => {
      held = { value: null, version: held.version + 1 };
    },
    on: null,
    get: async () => held,
    set: async (value, version) => {
      if (version !== held.version) throw new Error("stale");
      held = { value, version: version + 1 };
      return { version: held.version };
    },
  };
}

const soniox = (apiKey: string) => ({ apiKey, model: "stt-rt-v6", baseUrl: "https://api.soniox.com" });

async function device(
  replica: VaultReplica,
  members: () => readonly string[],
  signer?: Awaited<ReturnType<typeof testDevice>>["signer"],
  selected: () => string = () => MESH,
) {
  const fresh = await testDevice();
  const me = signer === undefined ? fresh : { ...fresh, signer, signPub: signer.signPub };
  const base = contextOf(me, []);
  const deps: MeshVaultDeps = {
    scope: async () => ({
      member: {
        mesh: selected(),
        members: new Set(members()),
        removed: new Set<string>(),
        records: [],
        self: me.signer,
      },
      replicas: async () => [replica],
    }),
    key: async () => me.key,
    storage: memoryStore(),
    now: base.now,
  };
  return { me, deps, vault: new MeshVault(deps) };
}

describe("the Soniox entry through the mesh vault", () => {
  test("saved on one device, opened on another once it was wrapped, with no password; settings carry no key", async () => {
    const shared = machine();
    const signPubs: string[] = [];
    const laptop = await device(shared, () => signPubs);
    const phone = await device(shared, () => signPubs);
    signPubs.push(laptop.me.signPub, phone.me.signPub);

    await laptop.vault.sync();
    await phone.vault.sync();
    await laptop.vault.saveSoniox({ apiKey: "sk-live", model: "stt-rt-v6", baseUrl: "https://api.soniox.com" });
    expect(laptop.vault.snapshot.soniox).toMatchObject({ kind: "saved", model: "stt-rt-v6", openers: 2 });
    expect(JSON.stringify(laptop.vault.snapshot)).not.toContain("sk-live");

    await phone.vault.sync();
    expect(phone.vault.snapshot.soniox.kind).toBe("saved");
    expect((await phone.vault.sonioxKey())?.apiKey).toBe("sk-live");
    expect(SONIOX_ENTRY).toBe("soniox");
  });

  test("a page that never opened Settings still opens the key for its first dictation (#3186)", async () => {
    const shared = machine();
    const signPubs: string[] = [];
    const laptop = await device(shared, () => signPubs);
    signPubs.push(laptop.me.signPub);
    await laptop.vault.saveSoniox({ apiKey: "sk-live", model: "stt-rt-v6", baseUrl: "https://api.soniox.com" });

    // The same device after a reload: a new vault over the same keys and machine, with no sync run yet.
    const reloaded = new MeshVault({
      scope: async () => ({
        member: {
          mesh: contextOf(laptop.me, []).mesh,
          members: new Set(signPubs),
          removed: new Set<string>(),
          records: [],
          self: laptop.me.signer,
        },
        replicas: async () => [shared],
      }),
      key: async () => laptop.me.key,
      storage: memoryStore(),
      now: contextOf(laptop.me, []).now,
    });
    expect((await reloaded.sonioxKey())?.apiKey).toBe("sk-live");
  });

  test("machines that come back with no vault get this device's own copy, not a new empty vault", async () => {
    const shared = machine();
    const signPubs: string[] = [];
    const laptop = await device(shared, () => signPubs);
    signPubs.push(laptop.me.signPub);
    await laptop.vault.saveSoniox({ apiKey: "sk-live", model: "stt-rt-v6", baseUrl: "https://api.soniox.com" });

    shared.empty();
    const restarted = new MeshVault(laptop.deps);
    expect((await restarted.sonioxKey())?.apiKey).toBe("sk-live");
    // The machine holds it again: a device with the same keys and no copy of its own reads it from there.
    const elsewhere = new MeshVault({ ...laptop.deps, storage: memoryStore() });
    expect((await elsewhere.sonioxKey())?.apiKey).toBe("sk-live");
    expect(JSON.stringify(await laptop.deps.storage.get(`vault-copy:${MESH}`))).not.toContain("sk-live");
  });

  test("a vault that had changed generation comes back whole: every member opens it again at once", async () => {
    const shared = machine();
    const signPubs: string[] = [];
    const laptop = await device(shared, () => signPubs);
    const phone = await device(shared, () => signPubs);
    const sold = await device(shared, () => signPubs);
    signPubs.push(laptop.me.signPub, phone.me.signPub, sold.me.signPub);
    await laptop.vault.sync();
    await phone.vault.sync();
    await sold.vault.sync();
    await laptop.vault.sync();
    signPubs.pop();
    await laptop.vault.sync();
    await laptop.vault.saveSoniox(soniox("sk-live"));

    shared.empty();
    expect((await new MeshVault(laptop.deps).sonioxKey())?.apiKey).toBe("sk-live");
    const elsewhere = new MeshVault({ ...phone.deps, storage: memoryStore() });
    expect((await elsewhere.sonioxKey())?.apiKey).toBe("sk-live");
  });

  test("a vault another device started again is adopted, and gets the entry only this device still has", async () => {
    const shared = machine();
    const signPubs: string[] = [];
    const laptop = await device(shared, () => signPubs);
    const phone = await device(shared, () => signPubs);
    signPubs.push(laptop.me.signPub, phone.me.signPub);
    await laptop.vault.saveSoniox(soniox("sk-live"));

    shared.empty();
    await phone.vault.sync();
    // The phone's new vault is not sealed to the laptop yet: the laptop still dictates, and announces itself.
    expect((await new MeshVault(laptop.deps).sonioxKey())?.apiKey).toBe("sk-live");
    await phone.vault.sync();
    await laptop.vault.sync();
    await phone.vault.sync();
    expect((await phone.vault.sonioxKey())?.apiKey).toBe("sk-live");
  });

  test("an own copy never replaces a newer key, even one this device saved in a vault it started again", async () => {
    const later = { now: () => "2026-11-25T00:00:00.000Z" };
    const newest = async (): Promise<string | undefined> => {
      const shared = machine();
      const signPubs: string[] = [];
      const laptop = await device(shared, () => signPubs);
      signPubs.push(laptop.me.signPub);
      await laptop.vault.saveSoniox(soniox("sk-old"));

      shared.empty();
      // A release that keeps no copy of its own ran in between, and the key was typed in again.
      await new MeshVault({ ...laptop.deps, ...later, storage: memoryStore() }).saveSoniox(soniox("sk-new"));
      const updated = new MeshVault({ ...laptop.deps, ...later });
      await updated.sync();
      return (await updated.sonioxKey())?.apiKey;
    };
    // The record ids break the tie between two first generations, so one run could pass by luck.
    expect(new Set(await Promise.all(Array.from({ length: 8 }, newest)))).toEqual(new Set(["sk-new"]));
  });

  test("a removed device opens nothing saved after its removal, though this device's copy was sealed to it", async () => {
    const shared = machine();
    const signPubs: string[] = [];
    const laptop = await device(shared, () => signPubs);
    const lost = await device(shared, () => signPubs);
    signPubs.push(laptop.me.signPub, lost.me.signPub);
    await laptop.vault.saveSoniox(soniox("sk-old"));
    await lost.vault.sync();
    await laptop.vault.sync();
    await lost.vault.sync();
    expect((await lost.vault.sonioxKey())?.apiKey).toBe("sk-old");

    // The machines lose the vault, so the laptop's copy, sealed to the lost device too, is what comes back.
    signPubs.splice(signPubs.indexOf(lost.me.signPub), 1);
    shared.empty();
    const restarted = new MeshVault(laptop.deps);
    await restarted.sync();
    expect(restarted.snapshot.soniox).toMatchObject({ kind: "saved", openers: 1, replace: true });
    await restarted.saveSoniox(soniox("sk-new"));

    // It keeps its keys and still believes it is a member; its own copy is the old one.
    const believes = await device(shared, () => [laptop.me.signPub, lost.me.signPub], lost.me.signer);
    const theirs = new MeshVault({ ...believes.deps, key: lost.deps.key, storage: lost.deps.storage });
    expect((await theirs.sonioxKey())?.apiKey).not.toBe("sk-new");
    await theirs.sync();
    expect((await theirs.sonioxKey())?.apiKey).not.toBe("sk-new");
    expect((await new MeshVault({ ...believes.deps, key: lost.deps.key }).sonioxKey())?.apiKey).not.toBe("sk-new");
    // Nor does what it writes back displace the newer key.
    await restarted.sync();
    expect((await restarted.sonioxKey())?.apiKey).toBe("sk-new");
    // With its own records caught up it opens nothing at all.
    expect(await lost.vault.sonioxKey()).toBeUndefined();
  });

  test("with no connection the vault says it needs a machine, member or not (#3069)", async () => {
    const signPubs: string[] = [];
    const member = await device(machine(), () => signPubs);
    signPubs.push(member.me.signPub);
    member.vault.offline();
    expect(member.vault.snapshot.phase).toBe("offline");
    const outsider = await device(machine(), () => []);
    outsider.vault.offline();
    expect(outsider.vault.snapshot.phase).toBe("offline");
  });

  test("a connected device outside the mesh cannot use the vault and reads as joining, not as asked to join (#3069)", async () => {
    const outsider = await device(machine(), () => []);
    await outsider.vault.sync();
    expect(outsider.vault.snapshot.phase).toBe("joining");
  });
});

describe("one device in two meshes", () => {
  test("each mesh keeps its key on a machine both reach, and after the other mesh changed generation", async () => {
    const shared = machine();
    const signPubs: string[] = [];
    let mesh = "mesh-home";
    const laptop = await device(
      shared,
      () => signPubs,
      undefined,
      () => mesh,
    );
    const phone = await device(
      shared,
      () => signPubs,
      undefined,
      () => "mesh-home",
    );
    signPubs.push(laptop.me.signPub, phone.me.signPub);
    await laptop.vault.saveSoniox(soniox("sk-home"));
    await phone.vault.sync();
    await laptop.vault.sync();
    mesh = "mesh-work";
    await laptop.vault.saveSoniox(soniox("sk-work"));
    expect(shared.text()).toContain("mesh-home");

    // The home mesh loses a device and rotates; the work mesh stays on its first generation.
    signPubs.pop();
    mesh = "mesh-home";
    await laptop.vault.sync();
    expect(laptop.vault.snapshot.soniox).toMatchObject({ kind: "saved", replace: true });
    mesh = "mesh-work";
    await laptop.vault.sync();
    // Read with no copy of its own, so what the machine holds is what is checked.
    const fromMachine = async () =>
      (await new MeshVault({ ...laptop.deps, storage: memoryStore() }).sonioxKey())?.apiKey;
    expect((await laptop.vault.sonioxKey())?.apiKey).toBe("sk-work");
    expect(await fromMachine()).toBe("sk-work");
    mesh = "mesh-home";
    expect((await laptop.vault.sonioxKey())?.apiKey).toBe("sk-home");
    expect(await fromMachine()).toBe("sk-home");
  });
});

describe("a member's changed vault key on a web-only device (#2828)", () => {
  test("the device keeps the old key and says a desktop has to confirm the change", async () => {
    const shared = machine();
    const signPubs: string[] = [];
    const laptop = await device(shared, () => signPubs);
    const phone = await device(shared, () => signPubs);
    signPubs.push(laptop.me.signPub, phone.me.signPub);
    await phone.vault.sync();
    await laptop.vault.sync();
    expect(laptop.vault.snapshot.keyChangesWaiting).toBe(0);

    const replaced = await device(shared, () => signPubs, phone.me.signer);
    await replaced.vault.sync();
    await laptop.vault.sync();
    expect(laptop.vault.snapshot.keyChangesWaiting).toBe(1);
  });
});
