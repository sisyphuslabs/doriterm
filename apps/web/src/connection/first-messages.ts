import type { FirstMessages } from "@doriface/relay-client";
import { guardedLocalStorage, type StorageLike } from "../storage/guarded.ts";

const PREFIX = "doriface.first-message:";

/**
 * The relays that said a first message may travel with the dial (#1271), kept in this browser so that the first dial after
 * a reload saves its round trip too.
 */
export const firstMessagesIn = (storage: StorageLike): FirstMessages => ({
  has: (relayUrl) => storage.getItem(PREFIX + relayUrl) === "1",
  learned: (relayUrl) => storage.setItem(PREFIX + relayUrl, "1"),
  forget: (relayUrl) => storage.removeItem(PREFIX + relayUrl),
});

export const pageFirstMessages: FirstMessages = firstMessagesIn(guardedLocalStorage());
