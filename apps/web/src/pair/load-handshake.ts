import type { pairAndOpen } from "./handshake.ts";

export type { PairedConnections, PairingWaitOptions } from "./handshake.ts";

export interface Pairing {
  readonly pairAndOpen: typeof pairAndOpen;
}

/** The pairing handshake, for code of the first screens: they load it when somebody pairs. */
export const loadPairing = (): Promise<Pairing> => import("./handshake.ts");
