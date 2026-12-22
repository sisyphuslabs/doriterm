import { describe, expect, test } from "bun:test";
import { EMPTY_VAULT, mergeVaults, type VaultDoc } from "./doc.ts";
import { signRecord } from "./records.ts";
import { MESH, contextOf, testDevice } from "./testing.ts";
import { maintain, resolveVault } from "./vault.ts";
import { joinRecipient, type VaultRecipient } from "./recipient.ts";

const keyOf = (device: VaultRecipient | undefined): string | undefined =>
  device === undefined ? undefined : joinRecipient(device);

const ATTACKER_RECIPIENT = "age1qyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqs3290gq";

describe("a member's vault key changes only with continuity (#2828)", () => {
  test("a new vault-device record for a member, signed only by the mesh card key, does not replace the member's vault key", async () => {
    const [laptop, phone] = [await testDevice(), await testDevice()];
    const members = [laptop, phone];
    let doc: VaultDoc = await maintain(EMPTY_VAULT, contextOf(laptop, members));
    doc = await maintain(doc, contextOf(phone, members));
    const before = keyOf(resolveVault(doc, contextOf(phone, members)).devices.get(laptop.signPub));
    expect(before).toBe(laptop.deviceKey.recipient);

    // Whoever holds the laptop's mesh card key (the page, #2828) signs a new device record with its own recipient.
    const forged = await signRecord(
      {
        v: 1,
        type: "vault-device",
        mesh: MESH,
        signPub: laptop.signPub,
        recipient: ATTACKER_RECIPIENT,
        protection: "non-extractable",
        at: "2026-11-25T00:00:00.000Z",
      },
      laptop.signer,
    );
    const swapped = mergeVaults(doc, { ...EMPTY_VAULT, devices: { [laptop.signPub]: forged } }, MESH);

    // Other devices keep the vault key they already hold for that member: no continuity, no change.
    expect(keyOf(resolveVault(swapped, contextOf(phone, members)).devices.get(laptop.signPub))).toBe(before);
  });

  test("while the change waits, wraps for that member go to the old recipient only; once confirmed, the new one is adopted", async () => {
    const [laptop, phone] = [await testDevice(), await testDevice()];
    const members = [laptop, phone];
    let doc: VaultDoc = await maintain(EMPTY_VAULT, contextOf(laptop, members));
    doc = await maintain(doc, contextOf(phone, members));
    resolveVault(doc, contextOf(phone, members));
    const rotated = { ...laptop, key: (await testDevice()).key };
    doc = await maintain(doc, contextOf(rotated, members));
    const newRecipient = rotated.key.recipient;

    const waiting = resolveVault(doc, contextOf(phone, members));
    expect(keyOf(waiting.devices.get(laptop.signPub))).toBe(laptop.deviceKey.recipient);
    expect(phone.pins.pending().get(laptop.signPub)).toBe(newRecipient);

    expect(phone.pins.confirm(laptop.signPub, newRecipient)).toBe(true);
    expect(keyOf(resolveVault(doc, contextOf(phone, members)).devices.get(laptop.signPub))).toBe(newRecipient);
    expect(phone.pins.pending().has(laptop.signPub)).toBe(false);
  });

  test("a confirmation names the waiting recipient exactly; any other one is refused", async () => {
    const [laptop, phone] = [await testDevice(), await testDevice()];
    const members = [laptop, phone];
    let doc: VaultDoc = await maintain(EMPTY_VAULT, contextOf(laptop, members));
    resolveVault(doc, contextOf(phone, members));
    doc = await maintain(doc, contextOf({ ...laptop, key: (await testDevice()).key }, members));
    resolveVault(doc, contextOf(phone, members));
    expect(phone.pins.confirm(laptop.signPub, ATTACKER_RECIPIENT)).toBe(false);
    expect(keyOf(resolveVault(doc, contextOf(phone, members)).devices.get(laptop.signPub))).toBe(
      laptop.deviceKey.recipient,
    );
  });

  test("after the member is revoked and added again, its next vault key is pinned as new", async () => {
    const [laptop, phone] = [await testDevice(), await testDevice()];
    const members = [laptop, phone];
    let doc: VaultDoc = await maintain(EMPTY_VAULT, contextOf(laptop, members));
    resolveVault(doc, contextOf(phone, members));
    const rejoined = { ...laptop, key: (await testDevice()).key };
    doc = await maintain(doc, contextOf(rejoined, members));
    phone.pins.reset(laptop.signPub);
    expect(keyOf(resolveVault(doc, contextOf(phone, members)).devices.get(laptop.signPub))).toBe(
      rejoined.key.recipient,
    );
  });
});
