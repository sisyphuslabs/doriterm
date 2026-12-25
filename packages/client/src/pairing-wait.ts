import { isJsonObject } from "@doriface/protocol";
import { HcConnection } from "./connection.ts";
import type { ByteLink } from "./link.ts";

const METHOD = "pairing.";
const line = (method: string, params: object): Uint8Array =>
  new TextEncoder().encode(`${JSON.stringify({ jsonrpc: "2.0", method: `${METHOD}${method}`, params })}\n`);

/** Why a host that was asking its owner connected nothing: the owner said no, nobody answered in time, or the offer was gone. */
const REASONS = ["denied", "expired", "used"] as const;
export type PairingRefusal = (typeof REASONS)[number];

/** The host's first line to a pairing device that said it can wait: the owner is being asked, for at most `waitMs`. */
export const pairingWaitLine = (waitMs: number): Uint8Array => line("waiting", { waitMs });
/** The host's last line to such a device before it closes. */
export const pairingRefusedLine = (reason: PairingRefusal): Uint8Array => line("refused", { reason });

/**
 * What a device whose app cannot wait gets in place of the hello answer: apps since before this line show its message
 * word for word. It is the core's own shape for an error before the hello, so it carries no JSON-RPC fields.
 */
export const PAIRING_OUTDATED_LINE = new TextEncoder().encode(
  `${JSON.stringify({ error: { message: "Update Doriterm on this device, then use this invite again." } })}\n`,
);

export class PairingRefusedError extends Error {
  override readonly name = "PairingRefusedError";
  readonly reason: PairingRefusal;

  constructor(reason: PairingRefusal, options?: ErrorOptions) {
    super(`the pairing was refused: ${reason}`, options);
    this.reason = reason;
  }
}

/** How long a host that does not ask has to answer the hello, as on any connection. */
const ANSWER_MS = 10_000;
/** A pairing line is short; a longer first line is the core's. */
const MAX_LINE = 256;
const LF = 10;

export interface PairingOpenOptions {
  /**
   * The host asks its owner now, for at most `forMs`: show the digits and wait. Never called by a host that pairs without
   * asking.
   */
  readonly onWaiting: (forMs: number) => void;
  /** The longest the owner may take: the offer's own life. The host's line may say less. */
  readonly waitMs: number;
  /** The link says already that this host asks, as an agent's does: waits from the start, without the host's line. */
  readonly asks?: boolean | undefined;
}

/** The method and params of a pairing line, or undefined for anything else, which is the core's. */
function pairingLine(bytes: Uint8Array): { readonly method: string; readonly params: object } | undefined {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
  if (!isJsonObject(value)) return undefined;
  const { method, params } = value;
  return typeof method === "string" && method.startsWith(METHOD)
    ? { method: method.slice(METHOD.length), params: Object(params) }
    : undefined;
}

/**
 * Opens the connection of a pairing session. A host that asks its owner says so first and answers the hello once the
 * owner approved, or says why not ({@link PairingRefusedError}); any other host answers at once.
 */
export async function openPairing(link: ByteLink, options: PairingOpenOptions): Promise<HcConnection> {
  const { onWaiting, waitMs, asks = false } = options;
  let timer = setTimeout(() => link.close(), asks ? waitMs : ANSWER_MS);
  let refused: PairingRefusal | undefined;
  let head: number[] | undefined = [];
  if (asks) onWaiting(waitMs);
  const hear = (bytes: Uint8Array): boolean => {
    const said = pairingLine(bytes);
    if (said === undefined) return false;
    if (said.method === "waiting" && !asks) {
      const told: unknown = Reflect.get(said.params, "waitMs");
      const forMs = typeof told === "number" ? Math.min(Math.max(told, 0), waitMs) : waitMs;
      clearTimeout(timer);
      timer = setTimeout(() => link.close(), forMs);
      onWaiting(forMs);
    }
    if (said.method === "refused") refused = REASONS.find((reason) => reason === Reflect.get(said.params, "reason"));
    return true;
  };
  const heard: ByteLink = {
    send: (bytes) => link.send(bytes),
    close: () => link.close(),
    onClose: (listener) => link.onClose(listener),
    onData: (listener) =>
      link.onData((bytes) => {
        // Every line up to the first that is not a pairing line is read here; from then on all of it is the core's.
        for (let index = 0; index < bytes.length; index++) {
          if (head === undefined) return listener(bytes.subarray(index));
          const byte = bytes[index] ?? 0;
          head.push(byte);
          if (byte !== LF && head.length <= MAX_LINE) continue;
          const whole = Uint8Array.from(head);
          head = byte === LF && hear(whole) ? [] : undefined;
          if (head === undefined) listener(whole);
        }
        return undefined;
      }),
  };
  if (link.lost !== undefined) heard.lost = (reason) => link.lost?.(reason) === true;
  if (link.heardAt !== undefined) heard.heardAt = () => link.heardAt?.();
  try {
    return await HcConnection.open(heard, { handshakeTimeoutMs: ANSWER_MS + waitMs });
  } catch (error) {
    throw refused === undefined ? error : new PairingRefusedError(refused, { cause: error });
  } finally {
    clearTimeout(timer);
  }
}
