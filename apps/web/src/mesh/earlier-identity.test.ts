import { base64urlEncode } from "@doriface/crypto";
import { expect, test } from "bun:test";
import { type KeyValueStore, memoryStore } from "../storage/idb.ts";
import { keepKeysIn, KeyVault } from "../storage/key-vault.ts";
import { leaveAsEarlier, setEarlierAside } from "./earlier-identity.ts";
import { DEFAULT_SLOT } from "./identity-slots.ts";
import { joinedStore, meshFixture } from "./mesh-fixture.test-support.ts";
import { writeRecord } from "./membership-list.ts";
import { currentRecord } from "./mesh-record.ts";
import type { RosterContext } from "./roster-client.ts";

const WAITING = "mesh.earlier-identities";

/** A phone paired before the app kept keys: a membership and both keys in the page's storage, none in the app's store. */
async function pairedBefore() {
  const page = memoryStore();
  const mesh = meshFixture();
  await joinedStore(page, mesh, DEFAULT_SLOT);
  const sealed: string[] = [];
  const vault = new KeyVault({
    unlock: async () => ({ unlocked: true, keys: {} }),
    save: async ({ name }) => void sealed.push(name),
    remove: async () => undefined,
  });
  await vault.unlock();
  keepKeysIn(page, vault);
  return { page, mesh, sealed, memberships: (await currentRecord(page)).memberships };
}

/** The mesh as the asked machine leaves it: the client is gone, as after its signed removal. */
const answered = async (context: RosterContext): Promise<void> => {
  const removed = { ...context.bundle.snapshot(), phase: "removed" as const, machines: [] };
  context.bundle.snapshot = () => removed;
};

test("the old identity leaves with its own keys, through the next machine when one does not answer (#707)", async () => {
  const { page, mesh, sealed, memberships } = await pairedBefore();
  await setEarlierAside(memberships, page);
  const asked: { hostId: string; signPub: string; devicePub: string; action: string; relayUrl: string | undefined }[] =
    [];
  await leaveAsEarlier(async (machine, context) => {
    asked.push({
      hostId: machine.hostId,
      signPub: base64urlEncode(context.identity.card.publicKey),
      devicePub: base64urlEncode(context.identity.device.publicKey),
      action: context.action,
      relayUrl: context.relayUrl,
    });
    if (asked.length === 1) throw new Error("the machine is offline");
    await answered(context);
  }, page);
  expect(asked.map((each) => each.hostId).toSorted()).toEqual([...mesh.hostIds].toSorted());
  for (const each of asked)
    expect(each).toMatchObject({ ...mesh.keys, action: "leave", relayUrl: mesh.membership.relayUrl });
  expect(await page.get(WAITING)).toBeUndefined();
  // An unprotected key never enters the app's key store, not even for this.
  expect(sealed).toEqual([]);
});

test("an old identity is set aside once, and one that reaches no machine leaves at a later try (#707)", async () => {
  const { page, memberships } = await pairedBefore();
  await setEarlierAside(memberships, page);
  await setEarlierAside(memberships, page);
  await leaveAsEarlier(async () => {
    throw new Error("offline");
  }, page);
  expect(await page.get(WAITING)).toHaveLength(1);
  await leaveAsEarlier((_, context) => answered(context), page);
  expect(await page.get(WAITING)).toBeUndefined();
});

test("an old identity the new pairing's mesh already removed is let go without asking a machine (#707)", async () => {
  const { page, mesh, memberships } = await pairedBefore();
  await setEarlierAside(memberships, page);
  const [before] = memberships;
  if (before === undefined) throw new Error("the fixture holds no membership");
  const again = [{ ...before, keySlot: "again", records: [...before.records, mesh.removal()] }];
  await writeRecord(page, { memberships: again, slots: [], next: 9 });
  let asked = 0;
  await leaveAsEarlier(async () => {
    asked += 1;
    throw new Error("the machine refuses a removed key");
  }, page);
  expect(asked).toBe(0);
  expect(await page.get(WAITING)).toBeUndefined();
});

test("a browser sets nothing aside: its keys stay where they are (#707)", async () => {
  const page: KeyValueStore = memoryStore();
  await joinedStore(page, meshFixture(), DEFAULT_SLOT);
  await setEarlierAside((await currentRecord(page)).memberships, page);
  expect(await page.get(WAITING)).toBeUndefined();
});
