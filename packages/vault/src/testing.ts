import { recipientPins } from "./pins.ts";
import { base64urlEncode, generateX25519, rawStaticKey } from "@doriface/crypto";
import { ed25519 } from "@noble/curves/ed25519.js";
import { RevisionLedger, toBase64 } from "typevault/core";
import {
  type DeviceKey,
  type HolderMemory,
  holderMemory,
  type MemberSigner,
  type StrangerMemory,
  strangerMemory,
  type VaultContext,
} from "./context.ts";
import { deviceKeyOf, KEM_SEED_BYTES } from "./device-key.ts";
import type { VaultDoc } from "./doc.ts";
import { type Keyholder, localKeyholder } from "./keyholder.ts";
import { splitRecipient } from "./recipient.ts";
import { signRecord, wrapDigest } from "./records.ts";

export const MESH = "mesh-test";
export const NOW = "2026-11-24T00:00:00.000Z";

const isKeyPair = (value: CryptoKey | CryptoKeyPair): value is CryptoKeyPair => "privateKey" in value;

export interface TestDevice {
  readonly signPub: string;
  readonly signer: MemberSigner;
  readonly deviceKey: DeviceKey;
  readonly key: Keyholder;
  readonly ledger: RevisionLedger;
  readonly memory: HolderMemory;
  readonly strangers: StrangerMemory;
  readonly pins: ReturnType<typeof recipientPins>;
}

/** A member device: an Ed25519 mesh signing key and a non-extractable WebCrypto X25519 vault key, as a browser holds. */
export async function testDevice(): Promise<TestDevice> {
  const secret = ed25519.utils.randomSecretKey();
  const signPub = base64urlEncode(ed25519.getPublicKey(secret));
  const pair = await crypto.subtle.generateKey({ name: "X25519" }, false, ["deriveBits"]);
  if (!isKeyPair(pair)) throw new Error("X25519 generateKey returned a single key");
  const deviceKey = await deviceKeyOf({
    identity: pair.privateKey,
    x25519: rawStaticKey(generateX25519()),
    kemSeed: crypto.getRandomValues(new Uint8Array(KEM_SEED_BYTES)),
    protection: "non-extractable",
  });
  return {
    signPub,
    signer: { signPub, sign: async (message) => ed25519.sign(message, secret) },
    deviceKey,
    key: localKeyholder(deviceKey),
    ledger: new RevisionLedger(),
    memory: holderMemory(),
    strangers: strangerMemory(),
    pins: recipientPins(),
  };
}

export const contextOf = (device: TestDevice, members: readonly TestDevice[]): VaultContext => ({
  mesh: MESH,
  members: new Set(members.map((member) => member.signPub)),
  self: device.signer,
  key: device.key,
  ledger: device.ledger,
  memory: device.memory,
  strangers: device.strangers,
  pins: device.pins,
  removed: new Set(),
  now: () => NOW,
});

/** The first byte of a wrap format no build reads: age's is the letter "a", the hybrid one's is 2 (#3404). */
const NEWER_FORMAT = 0xff;

/** `doc` with every wrap replaced by one in a format only a newer build reads, signed by the member `by`. */
export async function sealedByNewerBuild(doc: VaultDoc, by: TestDevice): Promise<VaultDoc> {
  const wrap = toBase64(Uint8Array.of(NEWER_FORMAT, 1, 2, 3));
  const wraps: Record<string, VaultDoc["wraps"][string]> = {};
  for (const [tier, holders] of Object.entries(doc.wraps)) {
    const kept: Record<string, VaultDoc["wraps"][string][string]> = {};
    for (const holder of Object.keys(holders)) {
      const body = {
        v: 1,
        type: "vault-wrap",
        mesh: MESH,
        tier,
        holder,
        recipient: splitRecipient(by.deviceKey.recipient).recipient,
        digest: wrapDigest(wrap),
        by: by.signPub,
        at: NOW,
      } as const;
      // oxlint-disable-next-line no-await-in-loop -- one signature after another
      kept[holder] = { [by.signPub]: { ...(await signRecord(body, by.signer)), wrap } };
    }
    wraps[tier] = kept;
  }
  return { ...doc, wraps };
}
