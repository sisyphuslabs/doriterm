import { describe, expect, test } from "bun:test";
import { fromBase64, toBase64 } from "typevault/core";
import { EMPTY_VAULT, type VaultDoc } from "./doc.ts";
import { signRecord, wrapDigest } from "./records.ts";
import { contextOf, MESH, NOW, sealedByNewerBuild, type TestDevice, testDevice } from "./testing.ts";
import { maintain, readEntry, resolveVault, writeEntry } from "./vault.ts";

const SONIOX = "soniox";
const fields = { $default: { type: "secret", value: "sk-1" } } as const;

/** A vault `laptop` started, holding one entry, with every wrap in a format only a newer build writes. */
async function newerVault(laptop: TestDevice, members: readonly TestDevice[]): Promise<VaultDoc> {
  const started = await maintain(EMPTY_VAULT, contextOf(laptop, members));
  return sealedByNewerBuild(await writeEntry(started, contextOf(laptop, members), SONIOX, fields), laptop);
}

describe("a vault a newer build sealed (#3404)", () => {
  test("reads as outdated on a device that cannot open the new format, not as waiting for another device", async () => {
    const [laptop, old] = [await testDevice(), await testDevice()];
    const members = [laptop, old];
    const doc = await newerVault(laptop, members);
    expect((await readEntry(doc, contextOf(old, members), SONIOX)).kind).toBe("outdated");
    await expect(writeEntry(doc, contextOf(old, members), SONIOX, fields)).rejects.toThrow("Update Doriterm");
  });

  test("is left alone by that device: it announces itself and starts no other generation", async () => {
    const [laptop, old] = [await testDevice(), await testDevice()];
    const members = [laptop, old];
    const doc = await newerVault(laptop, members);
    const after = await maintain(doc, contextOf(old, members));
    expect(Object.keys(after.devices)).toContain(old.signPub);
    expect([after.tiers, after.wraps, after.entries]).toEqual([doc.tiers, doc.wraps, doc.entries]);
  });

  test("a device only waiting for its wrap in the known format still reads as locked", async () => {
    const [laptop, joining] = [await testDevice(), await testDevice()];
    const members = [laptop, joining];
    const started = await maintain(EMPTY_VAULT, contextOf(laptop, members));
    const doc = await writeEntry(started, contextOf(laptop, members), SONIOX, fields);
    expect((await readEntry(doc, contextOf(joining, members), SONIOX)).kind).toBe("locked");
  });

  test("a newer format claimed by someone outside the mesh tells nobody to update", async () => {
    const [laptop, joining, stranger] = [await testDevice(), await testDevice(), await testDevice()];
    const members = [laptop, joining];
    const started = await maintain(EMPTY_VAULT, contextOf(laptop, members));
    const doc = await writeEntry(started, contextOf(laptop, members), SONIOX, fields);
    const tier = resolveVault(doc, contextOf(laptop, members)).tier?.id ?? "";
    const wrap = toBase64(Uint8Array.of(0xff, 1, 1));
    const body = {
      v: 1,
      type: "vault-wrap",
      mesh: MESH,
      tier,
      holder: joining.signPub,
      recipient: joining.deviceKey.recipient,
      digest: wrapDigest(wrap),
      by: stranger.signPub,
      at: NOW,
    } as const;
    const planted = { ...(await signRecord(body, stranger.signer)), wrap };
    const claimed = {
      ...doc,
      wraps: { ...doc.wraps, [tier]: { ...doc.wraps[tier], [joining.signPub]: { [stranger.signPub]: planted } } },
    };
    expect(fromBase64(wrap)[0]).toBe(0xff);
    expect((await readEntry(claimed, contextOf(joining, members), SONIOX)).kind).toBe("locked");
  });
});
