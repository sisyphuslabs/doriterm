import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { addsHybrid, holdsKey } from "./recipient.ts";

/**
 * The vault key this device accepted for each member, kept on the device (#2828). The first recipient seen for a
 * member is pinned; a later record that names another recipient is held as pending and never sealed to until the
 * owner confirms it on a desktop. The first hybrid key a member adds to its pinned age recipient is taken the same way
 * (#3404), and from then on a change of either half is a changed key. A member's pin is cleared only when the member is revoked and added again.
 */
export interface RecipientPins {
  /** The pinned recipient for `signPub`, pinning `offered` when the member has none yet. */
  pinned(signPub: string, offered: string): string;
  /** Records `offered` as waiting for confirmation when it differs from the pin. */
  propose(signPub: string, offered: string): void;
  pending(): ReadonlyMap<string, string>;
}

export interface RecipientPinsSnapshot {
  readonly pinned: Readonly<Record<string, string>>;
  readonly pending: Readonly<Record<string, string>>;
}

export function recipientPins(initial: RecipientPinsSnapshot = { pinned: {}, pending: {} }) {
  const pinned = new Map(Object.entries(initial.pinned));
  const waiting = new Map(Object.entries(initial.pending));
  return {
    pinned(signPub: string, offered: string): string {
      const held = pinned.get(signPub);
      if (held !== undefined && !addsHybrid(held, offered)) return held;
      pinned.set(signPub, offered);
      return offered;
    },
    propose(signPub: string, offered: string): void {
      const held = pinned.get(signPub);
      if (held !== undefined && holdsKey(held, offered)) waiting.delete(signPub);
      else waiting.set(signPub, offered);
    },
    pending: (): ReadonlyMap<string, string> => new Map(waiting),
    /** The owner confirmed the pending recipient for `signPub` in a native dialog: it becomes the pin. */
    confirm(signPub: string, recipient: string): boolean {
      if (waiting.get(signPub) !== recipient) return false;
      pinned.set(signPub, recipient);
      waiting.delete(signPub);
      return true;
    },
    /** The member was revoked and added again: its next record is pinned as new. */
    reset(signPub: string): void {
      pinned.delete(signPub);
      waiting.delete(signPub);
    },
    snapshot: (): RecipientPinsSnapshot => ({
      pinned: Object.fromEntries(pinned),
      pending: Object.fromEntries(waiting),
    }),
  };
}

/**
 * The short form of a vault recipient that every device shows for a key change (#2828): SHA-256 over the exact recipient
 * string, its first 16 hex chars in groups of four. The same function on desktop and web, so the owner can compare them.
 */
export function recipientFingerprint(recipient: string): string {
  return (
    bytesToHex(sha256(utf8ToBytes(recipient)))
      .slice(0, 16)
      .match(/.{4}/g) ?? []
  ).join(" ");
}
