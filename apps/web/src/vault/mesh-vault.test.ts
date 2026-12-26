import { describe, expect, test } from "bun:test";
import { type JsonValue, parseJson } from "@doriface/protocol";
import { maintain, parseVaultDoc, writeEntry } from "@doriface/vault";
import { contextOf, sealedByNewerBuild, testDevice } from "../../../../packages/vault/src/testing.ts";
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
  return { me, vault: new MeshVault(deps), reload: () => new MeshVault(deps) };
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

/** A newer build on `author` starts a new generation in a format this one cannot open, with a new key in it. */
async function movedOn(shared: VaultReplica, author: Awaited<ReturnType<typeof device>>, members: readonly string[]) {
  const { value, version } = await shared.get();
  const fresh = await testDevice();
  const ctx = {
    ...contextOf(author.me, []),
    members: new Set(members),
    memory: { holders: () => new Set(["a-removed-device"]), remember: () => undefined },
    ledger: fresh.ledger,
  };
  const rotated = await maintain(parseVaultDoc(value), ctx);
  const written = await writeEntry(rotated, ctx, SONIOX_ENTRY, { $default: { type: "secret", value: "sk-next" } });
  await shared.set(parseJson(JSON.stringify(await sealedByNewerBuild(written, author.me))), version);
}

describe("a device whose app is too old for the vault (#3404)", () => {
  const KEY = { apiKey: "sk-live", model: "stt-rt-v6", baseUrl: "https://api.soniox.com" };

  test("it says to update, and dictation keeps the key it had, also after a reload", async () => {
    const shared = machine();
    const signPubs: string[] = [];
    const laptop = await device(shared, () => signPubs);
    const old = await device(shared, () => signPubs);
    signPubs.push(laptop.me.signPub, old.me.signPub);
    await laptop.vault.sync();
    await old.vault.sync();
    await laptop.vault.saveSoniox(KEY);
    await old.vault.sync();
    expect((await old.vault.sonioxKey())?.apiKey).toBe("sk-live");

    await movedOn(shared, laptop, signPubs);
    await old.vault.sync();
    expect(old.vault.snapshot.soniox).toEqual({ kind: "outdated", kept: true });
    expect((await old.vault.sonioxKey())?.apiKey).toBe("sk-live");
    expect((await old.reload().sonioxKey())?.apiKey).toBe("sk-live");
    await expect(old.vault.saveSoniox(KEY)).rejects.toThrow("Update Doriterm");
  });

  test("a device that never opened the vault says to update and has no key", async () => {
    const shared = machine();
    const signPubs: string[] = [];
    const laptop = await device(shared, () => signPubs);
    const old = await device(shared, () => signPubs);
    signPubs.push(laptop.me.signPub);
    await laptop.vault.saveSoniox(KEY);
    await movedOn(shared, laptop, signPubs);
    signPubs.push(old.me.signPub);
    await old.vault.sync();
    expect(old.vault.snapshot.soniox).toEqual({ kind: "outdated", kept: false });
    expect(await old.vault.sonioxKey()).toBeUndefined();
  });

  test("the key it had is not used once the device is no longer a member", async () => {
    const shared = machine();
    const signPubs: string[] = [];
    const laptop = await device(shared, () => signPubs);
    const old = await device(shared, () => signPubs);
    signPubs.push(laptop.me.signPub, old.me.signPub);
    await laptop.vault.sync();
    await old.vault.sync();
    await laptop.vault.saveSoniox(KEY);
    await old.vault.sync();
    signPubs.pop();
    await movedOn(shared, laptop, signPubs);
    await old.vault.sync();
    expect(await old.vault.sonioxKey()).toBeUndefined();
  });
});
