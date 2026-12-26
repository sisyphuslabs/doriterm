import { describe, expect, test } from "bun:test";
import type { JsonValue } from "@doriface/protocol";
import { contextOf, testDevice } from "../../../../packages/vault/src/testing.ts";
import { memoryStore } from "../storage/idb.ts";
import { MeshVault, type MeshVaultDeps, SONIOX_ENTRY } from "./mesh-vault.ts";
import type { VaultReplica } from "./vault-sync.ts";

function machine(): VaultReplica {
  let held: { value: JsonValue; version: number } = { value: null, version: 0 };
  return {
    on: null,
    get: async () => held,
    set: async (value, version) => {
      if (version !== held.version) throw new Error("stale");
      held = { value, version: version + 1 };
      return { version: held.version };
    },
  };
}

async function device(
  replica: VaultReplica,
  members: () => readonly string[],
  signer?: Awaited<ReturnType<typeof testDevice>>["signer"],
) {
  const fresh = await testDevice();
  const me = signer === undefined ? fresh : { ...fresh, signer, signPub: signer.signPub };
  const base = contextOf(me, []);
  const deps: MeshVaultDeps = {
    scope: async () => ({
      member: {
        mesh: base.mesh,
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
  return { me, vault: new MeshVault(deps) };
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

/** A machine whose next read waits until `release`. */
function heldMachine() {
  const shared = machine();
  const asked = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  let hold = true;
  const get: VaultReplica["get"] = async () => {
    const copy = await shared.get();
    if (hold) {
      hold = false;
      asked.resolve();
      await gate.promise;
    }
    return copy;
  };
  return { replica: { ...shared, get }, asked: asked.promise, release: gate.resolve };
}

/** One device in the mesh `selected()` names, whose copy is on that mesh's machine. */
async function selecting(selected: () => { readonly mesh: string; readonly replica: VaultReplica }) {
  const me = await testDevice();
  const base = contextOf(me, [me]);
  return new MeshVault({
    scope: async () => {
      const { mesh, replica } = selected();
      return {
        member: { mesh, members: new Set([me.signPub]), removed: new Set(), records: [], self: base.self },
        replicas: async () => [replica],
      };
    },
    key: async () => base.key,
    storage: memoryStore(),
    now: base.now,
  });
}

describe("rounds that overlap", () => {
  const KEY = { apiKey: "sk-live", model: "stt-rt-v6", baseUrl: "https://api.soniox.com" };

  test("a sync that ends after the connection dropped leaves the vault offline", async () => {
    const { replica, asked, release } = heldMachine();
    const vault = await selecting(() => ({ mesh: "mesh-a", replica }));
    const syncing = vault.sync();
    await asked;
    vault.offline();
    release();
    await syncing;
    expect(vault.snapshot.phase).toBe("offline");
  });

  test("a sync of the mesh selected before ends without replacing the one selected now", async () => {
    const before = heldMachine();
    let selected = { mesh: "mesh-a", replica: before.replica };
    const vault = await selecting(() => selected);
    const syncing = vault.sync();
    await before.asked;
    selected = { mesh: "mesh-b", replica: machine() };
    await vault.saveSoniox(KEY);
    expect(vault.snapshot.soniox.kind).toBe("saved");
    before.release();
    await syncing;
    expect(vault.snapshot.soniox.kind).toBe("saved");
  });

  test("a saved key shows although a sync of the same mesh started and ended during the save", async () => {
    const { replica, asked, release } = heldMachine();
    const vault = await selecting(() => ({ mesh: "mesh-a", replica }));
    const saving = vault.saveSoniox(KEY);
    await asked;
    await vault.sync();
    release();
    await saving;
    expect(vault.snapshot.soniox.kind).toBe("saved");
  });
});
