import { describe, expect, test } from "bun:test";
import type { JsonValue } from "@doriface/protocol";
import { contextOf, MESH, testDevice } from "../../../../packages/vault/src/testing.ts";
import { memoryStore } from "../storage/idb.ts";
import { MeshVault, type MeshVaultDeps, SONIOX_ENTRY } from "./mesh-vault.ts";
import type { VaultReplica } from "./vault-sync.ts";

function machine(): VaultReplica & { readonly text: () => string } {
  let held: { value: JsonValue; version: number } = { value: null, version: 0 };
  return {
    text: () => JSON.stringify(held.value),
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
