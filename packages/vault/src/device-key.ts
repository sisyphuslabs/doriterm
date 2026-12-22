import {
  base64urlEncode,
  type HybridSealIdentity,
  hybridSealKey,
  isHybridSealed,
  kemKeygen,
  openHybrid,
  type StaticKey,
} from "@doriface/crypto";
import { type Identity, recipientOf, TypeVaultError, unseal } from "typevault/core";
import type { DeviceKey, KeyProtection } from "./context.ts";
import { joinRecipient } from "./recipient.ts";

/** The bytes a hybrid vault key's ML-KEM half is derived from (FIPS 203's d || z). */
export const KEM_SEED_BYTES = 64;

/**
 * A device's vault key over what its custodian stores: the age identity, which opens version 1 wraps, and the hybrid
 * key version 2 wraps are sealed to (#3404), an X25519 key of its own and an ML-KEM-768 seed.
 */
export async function deviceKeyOf(stored: {
  readonly identity: Identity;
  readonly x25519: StaticKey;
  readonly kemSeed: Uint8Array;
  readonly protection: KeyProtection;
}): Promise<DeviceKey> {
  const hybrid: HybridSealIdentity = { x25519: stored.x25519, kem: kemKeygen(stored.kemSeed) };
  return {
    recipient: joinRecipient({
      recipient: await recipientOf(stored.identity),
      hybrid: base64urlEncode(hybridSealKey(hybrid)),
    }),
    protection: stored.protection,
    async unseal(sealed) {
      if (!isHybridSealed(sealed)) return unseal([stored.identity], sealed);
      try {
        return await openHybrid(hybrid, sealed);
      } catch (cause) {
        if (cause instanceof Error) throw new TypeVaultError("denied", `cannot decrypt: ${cause.message}`);
        throw cause;
      }
    },
  };
}
