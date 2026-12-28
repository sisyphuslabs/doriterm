import { toBase64Url } from "./wire/index.ts";

/** Offered by a dial that carries its first message, and the relay's answer once it handed that message to the host. */
export const FIRST_INCLUDED = "doriface.first.v1";
/** The answer when it did not: the message goes on the socket, as ever. */
export const FIRST_SEPARATE = "doriface.v1";
/** Added to an ordinary dial, and what a relay that takes such messages says on that socket. */
export const FIRST_QUERY = ["first", "1"] as const;
export const FIRST_ANNOUNCED = "f:1";
/** The relay's cap, on the encoded message. */
const MAX_ENCODED_FIRST = 8 * 1024;
/** A session's first message (X25519, hybrid, hybrid without the static key) and a resume request: never a pairing. */
const CARRIED_KINDS: ReadonlySet<number | undefined> = new Set([0x01, 0x05, 0x08, 0x04]);

/** The subprotocols a dial offers to carry `message`, or undefined when it may not travel that way. */
export function firstProtocols(message: Uint8Array): readonly string[] | undefined {
  if (!CARRIED_KINDS.has(message[0])) return undefined;
  const encoded = toBase64Url(message);
  return encoded.length > MAX_ENCODED_FIRST ? undefined : [FIRST_INCLUDED, FIRST_SEPARATE, encoded];
}

/** Which relays said that a first message may travel with the dial. The host has no part in it. */
export interface FirstMessages {
  has(relayUrl: string): boolean;
  learned(relayUrl: string): void;
  /**
   * A dial that carried a message was turned down, or its message was not handed over. The ordinary dials that follow ask
   * again, so a relay that takes them is known again with the first one that opens.
   */
  forget(relayUrl: string): void;
}
