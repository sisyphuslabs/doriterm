import { base64urlDecode, isHybridSealKey } from "@doriface/crypto";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

/**
 * A member's vault key (#3404). `recipient` is the age X25519 recipient every build reads; `hybrid` is the X25519 +
 * ML-KEM-768 sealing key (base64url) that version 2 wraps go to, absent in what a build from before it announced.
 */
export interface VaultRecipient {
  readonly recipient: string;
  readonly hybrid?: string | undefined;
}

/** Both halves as the one string a pin, a confirmation dialog and a wrap request name a vault key by. */
export const joinRecipient = ({ recipient, hybrid }: VaultRecipient): string =>
  hybrid === undefined ? recipient : `${recipient} ${hybrid}`;

export function splitRecipient(text: string): VaultRecipient {
  const [recipient = "", hybrid] = text.split(" ");
  return { recipient, hybrid };
}

/**
 * Whether `offered` only adds the first hybrid key to the age recipient already `held`: an updated device, taken like
 * the first sight of a key. Any later change of either half is a changed key.
 */
export const addsHybrid = (held: string, offered: string): boolean => offered.startsWith(`${held} `);

/** Whether `held` is `offered`, or `offered` with the hybrid key left out: an old record, never a reason to go back. */
export const holdsKey = (held: string, offered: string): boolean => held === offered || addsHybrid(offered, held);

/** The id a version 2 wrap's signed record names its hybrid key by. */
export const hybridIdOf = (hybrid: string): string => bytesToHex(sha256(utf8ToBytes(hybrid)).subarray(0, 16));

/** The bytes of a hybrid key something can be sealed to; undefined for anything else a member announced. */
export function hybridKeyOf(hybrid: string): Uint8Array | undefined {
  try {
    const key = base64urlDecode(hybrid);
    return isHybridSealKey(key) ? key : undefined;
  } catch (cause) {
    if (cause instanceof Error) return undefined;
    throw cause;
  }
}
