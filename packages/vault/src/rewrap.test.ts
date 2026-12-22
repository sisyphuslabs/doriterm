import { describe, expect, test } from "bun:test";
import { fromBase64, generateSecretKey, publicKeyOf, sealWrap, toBase64 } from "typevault/core";
import { isHybridSealed } from "@doriface/crypto";
import { EMPTY_VAULT, mergeVaults, type VaultDoc } from "./doc.ts";
import { splitRecipient } from "./recipient.ts";
import { type DeviceBody, recordId, signRecord, type WrapBody, wrapDigest } from "./records.ts";
import { contextOf, MESH, NOW, type TestDevice, testDevice } from "./testing.ts";
import { maintain, readEntry, resolveVault, writeEntry } from "./vault.ts";

const SONIOX = "soniox";
const fields = { $default: { type: "secret", value: "sk-1" } } as const;
const LATER = "2026-12-01T00:00:00.000Z";

const ageOf = (device: TestDevice): string => splitRecipient(device.key.recipient).recipient;
/** `device` after its app updated: the same keys, at a later time. */
const updated = (device: TestDevice, members: readonly TestDevice[]) => ({
  ...contextOf(device, members),
  now: () => LATER,
});

/** A vault as a build from before #3404 left it: every device announced by its age recipient, every wrap age-sealed. */
async function version1Vault(
  devices: readonly TestDevice[],
): Promise<{ readonly doc: VaultDoc; readonly tier: string }> {
  const [author] = devices;
  if (author === undefined) throw new Error("a vault needs a device");
  const key = await generateSecretKey({ kind: "tier", tier: "mesh", gen: 1 });
  const common = { v: 1, mesh: MESH, at: NOW } as const;
  const tierRecord = await signRecord(
    { ...common, type: "vault-tier", tier: "mesh", gen: 1, ...(await publicKeyOf(key)), by: author.signPub },
    author.signer,
  );
  const tier = recordId(tierRecord);
  const announced = await Promise.all(
    devices.map(async (device) => {
      const body: DeviceBody = {
        ...common,
        type: "vault-device",
        signPub: device.signPub,
        recipient: ageOf(device),
        protection: "non-extractable",
      };
      return [device.signPub, await signRecord(body, device.signer)] as const;
    }),
  );
  const wraps = await Promise.all(
    devices.map(async (device) => {
      const wrap = toBase64(await sealWrap(key, [ageOf(device)]));
      const body: WrapBody = {
        ...common,
        type: "vault-wrap",
        tier,
        holder: device.signPub,
        recipient: ageOf(device),
        digest: wrapDigest(wrap),
        by: author.signPub,
      };
      return [device.signPub, { [author.signPub]: { ...(await signRecord(body, author.signer)), wrap } }] as const;
    }),
  );
  const empty: VaultDoc = {
    ...EMPTY_VAULT,
    devices: Object.fromEntries(announced),
    tiers: { [tier]: tierRecord },
    wraps: { [tier]: Object.fromEntries(wraps) },
  };
  return { doc: await writeEntry(empty, contextOf(author, devices), SONIOX, fields), tier };
}

const bodyOf = (record: { readonly body: string } | undefined): unknown => JSON.parse(record?.body ?? "null");
const secretOf = async (doc: VaultDoc, device: TestDevice, members: readonly TestDevice[]): Promise<unknown> => {
  const read = await readEntry(doc, contextOf(device, members), SONIOX);
  return read.kind === "open" ? read.payload.fields["$default"]?.value : read.kind;
};
/** The version of every wrap `holder` has for `tier`. */
const versionsOf = (doc: VaultDoc, tier: string, holder: TestDevice): number[] =>
  Object.values(doc.wraps[tier]?.[holder.signPub] ?? {}).map(({ wrap }) => (isHybridSealed(fromBase64(wrap)) ? 2 : 1));

describe("a vault from before hybrid wraps (#3404)", () => {
  test("still opens after the update, before anything is re-wrapped", async () => {
    const [laptop, phone] = [await testDevice(), await testDevice()];
    const { doc, tier } = await version1Vault([laptop, phone]);
    expect([versionsOf(doc, tier, laptop), versionsOf(doc, tier, phone)]).toEqual([[1], [1]]);
    expect(await secretOf(doc, phone, [laptop, phone])).toBe("sk-1");
  });

  test("is re-wrapped on the first unlock, in the same generation, and keeps every entry", async () => {
    const [laptop, phone] = [await testDevice(), await testDevice()];
    const members = [laptop, phone];
    const { doc: before, tier } = await version1Vault(members);
    let doc = await maintain(before, updated(laptop, members));
    expect(resolveVault(doc, contextOf(laptop, members)).tier?.id).toBe(tier);
    expect([versionsOf(doc, tier, laptop), versionsOf(doc, tier, phone)]).toEqual([[2], [1]]);

    // The phone updates later: it announces its hybrid key, and whichever device syncs next re-wraps for it.
    doc = await maintain(doc, updated(phone, members));
    expect(versionsOf(doc, tier, phone)).toEqual([2]);
    expect(doc.entries).toEqual(before.entries);
    expect([await secretOf(doc, laptop, members), await secretOf(doc, phone, members)]).toEqual(["sk-1", "sk-1"]);

    // Once every wrap is version 2 there is nothing left to do, and a machine's stale copy brings no version 1 back.
    expect(await maintain(doc, updated(laptop, members))).toEqual(doc);
    const again = await maintain(mergeVaults(doc, before, MESH), updated(phone, members));
    expect(versionsOf(again, tier, phone)).toEqual([2]);
  });

  test("a device not updated yet keeps its version 1 wrap and its access, and gets no new one of either version", async () => {
    const [laptop, old, joining] = [await testDevice(), await testDevice(), await testDevice()];
    const { doc: before, tier } = await version1Vault([laptop, old]);
    const members = [laptop, old, joining];
    const announced = (await version1Vault([joining])).doc.devices;
    const doc = await maintain(
      { ...before, devices: { ...before.devices, ...announced } },
      { ...updated(laptop, members) },
    );
    expect([versionsOf(doc, tier, old), versionsOf(doc, tier, joining)]).toEqual([[1], []]);
    expect(await secretOf(doc, old, members)).toBe("sk-1");
  });

  test("a device left out of a new generation gets in by itself once it is updated", async () => {
    const [laptop, old, lost] = [await testDevice(), await testDevice(), await testDevice()];
    const { doc: before, tier } = await version1Vault([laptop, old, lost]);
    const members = [laptop, old];
    // The laptop is updated and a device was removed: a new generation, and nothing to seal it to on the old device.
    let doc = await maintain(await maintain(before, updated(laptop, [laptop, old, lost])), updated(laptop, members));
    const rotated = resolveVault(doc, contextOf(laptop, members)).tier?.id ?? "";
    expect(rotated).not.toBe(tier);
    expect(versionsOf(doc, rotated, old)).toEqual([]);

    // The old device is updated: it announces its hybrid key, and the next device that syncs lets it in.
    doc = await maintain(doc, updated(old, members));
    doc = await maintain(doc, updated(laptop, members));
    expect(versionsOf(doc, rotated, old)).toEqual([2]);
    expect(resolveVault(doc, contextOf(old, members)).tier?.id).toBe(rotated);
    expect(await secretOf(doc, old, members)).toBe("sk-1");
  });

  test("what an updated device writes keeps the fields a build from before reads, so that build sees it can open", async () => {
    const laptop = await testDevice();
    const { doc: before, tier } = await version1Vault([laptop]);
    const doc = await maintain(before, updated(laptop, [laptop]));
    expect(bodyOf(doc.devices[laptop.signPub])).toMatchObject({ v: 1, type: "vault-device", recipient: ageOf(laptop) });
    expect(bodyOf(doc.wraps[tier]?.[laptop.signPub]?.[laptop.signPub])).toMatchObject({
      v: 1,
      type: "vault-wrap",
      recipient: ageOf(laptop),
    });
  });
});

describe("a version 2 wrap", () => {
  test("round-trips through its holder alone, and a changed byte in either KEM half opens nothing", async () => {
    const [laptop, phone] = [await testDevice(), await testDevice()];
    const handle = await laptop.key.generate(3);
    const wrap = await handle.wrapFor(phone.key.recipient);
    expect(isHybridSealed(wrap)).toBe(true);
    const opened = await phone.key.unwrap(wrap, 3, handle.publicKey);
    expect(opened?.publicKey).toEqual(handle.publicKey);
    expect(await laptop.key.unwrap(wrap, 3, handle.publicKey)).toBeUndefined();
    // Byte 1 starts the ML-KEM ciphertext, byte 1089 the ephemeral X25519 key.
    for (const at of [1, 1089]) {
      const changed = wrap.slice();
      changed[at] = (changed[at] ?? 0) ^ 1;
      // oxlint-disable-next-line no-await-in-loop -- one half after the other
      expect(await phone.key.unwrap(changed, 3, handle.publicKey)).toBeUndefined();
    }
  });

  test("is the only version written: a recipient without a hybrid key is refused", async () => {
    const [laptop, phone] = [await testDevice(), await testDevice()];
    const handle = await laptop.key.generate(1);
    await expect(handle.wrapFor(ageOf(phone))).rejects.toThrow("no hybrid vault key");
    await expect(handle.wrapFor(`${ageOf(phone)} AAAA`)).rejects.toThrow("no hybrid vault key");
  });

  test("a changed hybrid key waits for confirmation like a changed recipient; adding the first one does not", async () => {
    const [laptop, phone, other] = [await testDevice(), await testDevice(), await testDevice()];
    const members = [laptop, phone];
    const { doc: before } = await version1Vault(members);
    expect(resolveVault(before, contextOf(laptop, members)).devices.get(phone.signPub)?.hybrid).toBeUndefined();
    let doc = await maintain(before, updated(phone, members));
    const { hybrid } = splitRecipient(phone.key.recipient);
    expect(resolveVault(doc, contextOf(laptop, members)).devices.get(phone.signPub)?.hybrid).toBe(hybrid);
    expect(laptop.pins.pending().size).toBe(0);

    const swapped = `${ageOf(phone)} ${splitRecipient(other.key.recipient).hybrid ?? ""}`;
    const key = { ...phone.key, recipient: swapped };
    doc = await maintain(doc, { ...contextOf(phone, members), key, now: () => "2026-12-02T00:00:00.000Z" });
    expect(resolveVault(doc, contextOf(laptop, members)).devices.get(phone.signPub)?.hybrid).toBe(hybrid);
    expect(laptop.pins.pending().get(phone.signPub)).toBe(swapped);
  });
});
