import { describe, expect, test } from "bun:test";
import { memoryStore } from "../storage/idb.ts";
import { authorityOf } from "../storage/key-authority.ts";
import { loadDeviceKey } from "../connection/device-key.ts";
import { beginRetire, claimSlot, finishRetire } from "./enrollment.ts";
import { loadBrowserIdentity } from "./identity.ts";
import { DEFAULT_SLOT, SlotNotEnrolled, slotKeys } from "./identity-slots.ts";
import { MembershipStore } from "./membership.ts";
import { joinedStore, meshFixture } from "./mesh-fixture.test-support.ts";

const message = new Uint8Array([1, 2, 3]);
const peer = new Uint8Array(32).fill(9);
const nothing = async (): Promise<void> => undefined;

describe("every use of an enrolled key is authorized live, against storage (review of #2890)", () => {
  test("keys loaded before their mesh was left are refused after, for signing and for Noise", async () => {
    const storage = memoryStore();
    await joinedStore(storage, meshFixture(), DEFAULT_SLOT);
    await joinedStore(storage, meshFixture(), "second");
    const identity = await loadBrowserIdentity(slotKeys(storage, "second"), null);
    const device = await loadDeviceKey(slotKeys(storage, "second"), null);
    await identity.card.sign(message);
    await beginRetire(storage, "second");
    await expect(identity.card.sign(message)).rejects.toBeInstanceOf(SlotNotEnrolled);
    await expect(identity.device.dh(peer)).rejects.toBeInstanceOf(SlotNotEnrolled);
    await expect(device.dh(peer)).rejects.toBeInstanceOf(SlotNotEnrolled);
  });

  test("an operation already running when its mesh is left is refused at its next key use", async () => {
    const storage = memoryStore();
    await joinedStore(storage, meshFixture(), DEFAULT_SLOT);
    await joinedStore(storage, meshFixture(), "second");
    const identity = await loadBrowserIdentity(slotKeys(storage, "second"), null);
    const gate = Promise.withResolvers<void>();
    const running = (async () => {
      await identity.card.sign(message);
      await gate.promise;
      return identity.card.sign(message);
    })();
    await beginRetire(storage, "second");
    gate.resolve();
    await expect(running).rejects.toBeInstanceOf(SlotNotEnrolled);
  });

  test("a key of a retired generation is refused even when its slot is enrolled again", async () => {
    const storage = memoryStore();
    await joinedStore(storage, meshFixture(), DEFAULT_SLOT);
    const old = await loadBrowserIdentity(slotKeys(storage, DEFAULT_SLOT), null);
    const claim = await beginRetire(storage, DEFAULT_SLOT);
    if (claim === undefined) throw new Error("nothing was retired");
    await finishRetire(storage, claim, nothing);
    await claimSlot(storage, "new-tab");
    const renewed = await loadBrowserIdentity(slotKeys(storage, DEFAULT_SLOT), null);
    await renewed.card.sign(message);
    await expect(old.card.sign(message)).rejects.toBeInstanceOf(SlotNotEnrolled);
  });

  test("a pairing that loaded its key while a join stood on the default slot goes on as that join is dropped (#5529)", async () => {
    const storage = memoryStore();
    const join = await claimSlot(storage, "roster-refresh");
    const pairing = await loadDeviceKey(slotKeys(storage, DEFAULT_SLOT), null);
    const signing = await loadBrowserIdentity(slotKeys(storage, DEFAULT_SLOT), null);
    const claim = await beginRetire(storage, DEFAULT_SLOT, { generation: join.generation, claimOnly: true });
    if (claim === undefined) throw new Error("nothing was retired");
    expect(await pairing.dh(peer)).toHaveLength(32);
    const meanwhile = await loadDeviceKey(slotKeys(storage, DEFAULT_SLOT), null);
    await finishRetire(storage, claim, nothing);
    expect(await pairing.dh(peer)).toHaveLength(32);
    expect(await meanwhile.dh(peer)).toHaveLength(32);
    await claimSlot(storage, "another-refresh");
    expect(await pairing.dh(peer)).toHaveLength(32);
    // The join itself ended: what it would have signed for that mesh stays refused.
    await expect(signing.card.sign(message)).rejects.toBeInstanceOf(SlotNotEnrolled);
  });

  test("a pairing key loaded while a join stood is refused once that join's mesh is joined and left", async () => {
    const storage = memoryStore();
    const store = new MembershipStore(storage);
    await store.enroll("tab");
    const pairing = await loadDeviceKey(slotKeys(storage, DEFAULT_SLOT), null);
    await store.adopt(meshFixture().membership);
    expect(await pairing.dh(peer)).toHaveLength(32);
    const claim = await beginRetire(storage, DEFAULT_SLOT);
    if (claim === undefined) throw new Error("nothing was retired");
    await expect(pairing.dh(peer)).rejects.toBeInstanceOf(SlotNotEnrolled);
    await finishRetire(storage, claim, nothing);
    await expect(pairing.dh(peer)).rejects.toBeInstanceOf(SlotNotEnrolled);
    await loadDeviceKey(slotKeys(storage, DEFAULT_SLOT), null);
    await expect(pairing.dh(peer)).rejects.toBeInstanceOf(SlotNotEnrolled);
  });

  test.each([
    ["the default slot, for its mesh", DEFAULT_SLOT, "device-key"],
    ["another slot, for a join", "claimed", "mesh-identity/claimed/device-key"],
  ])("a key loaded on %s is refused after that ended, even put back as it was", async (_what, slot, stored) => {
    const storage = memoryStore();
    if (slot === DEFAULT_SLOT) await joinedStore(storage, meshFixture(), slot);
    else await new MembershipStore(storage, undefined, slot).enroll("tab");
    const device = await loadDeviceKey(slotKeys(storage, slot), null);
    const kept = await storage.get(stored);
    const claim = await beginRetire(storage, slot);
    if (claim === undefined) throw new Error("nothing was retired");
    await finishRetire(storage, claim, nothing);
    await storage.put(stored, kept);
    await expect(device.dh(peer)).rejects.toThrow("left or replaced");
  });

  test("a join dropped while a pairing is loading its key stops neither that load nor a first key", async () => {
    const storage = memoryStore();
    const join = await claimSlot(storage, "roster-refresh");
    const keys = slotKeys(storage, DEFAULT_SLOT);
    const grant = await authorityOf(keys)?.();
    if (grant === undefined) throw new Error("the slot's keys have no authority");
    await beginRetire(storage, DEFAULT_SLOT, { generation: join.generation, claimOnly: true });
    const { publicKey } = await loadDeviceKey(keys, null);
    await grant.bind({ "device-key": publicKey });
    await expect(grant.bind({ "device-key": publicKey, "mesh-sign-key": publicKey })).rejects.toBeInstanceOf(
      SlotNotEnrolled,
    );
  });

  test("a join dropped on any other slot takes its Noise key with it", async () => {
    const storage = memoryStore();
    await joinedStore(storage, meshFixture(), DEFAULT_SLOT);
    const join = await claimSlot(storage, "tab");
    const device = await loadDeviceKey(slotKeys(storage, join.slot), null);
    const claim = await beginRetire(storage, join.slot, { generation: join.generation, claimOnly: true });
    if (claim === undefined) throw new Error("nothing was retired");
    await expect(device.dh(peer)).rejects.toBeInstanceOf(SlotNotEnrolled);
    await finishRetire(storage, claim, nothing);
    await expect(device.dh(peer)).rejects.toBeInstanceOf(SlotNotEnrolled);
  });

  test("the default identity with no mesh is the pairing key, used as before", async () => {
    const storage = memoryStore();
    const device = await loadDeviceKey(slotKeys(storage, DEFAULT_SLOT), null);
    expect(await device.dh(peer)).toHaveLength(32);
  });
});
