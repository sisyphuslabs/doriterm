import { HELLO_REQUEST_LINE } from "@doriface/client";
import type { ByteLink } from "@doriface/client";
import {
  base64urlDecode,
  type ClientSuite,
  CloseCode,
  earlyAllowed,
  type SecureSession,
  secureLink,
  SecureLinkError,
} from "@doriface/crypto";
import { deviceKeyFor, type RelayDeps } from "./relay-deps.ts";
import type { ConnectionSettings } from "./settings.ts";

/** The host no longer knows this device (revoked, or its state was reset): retrying cannot help, pairing again can. */
export class DeviceNotPairedError extends Error {
  override readonly name = "DeviceNotPairedError";
  constructor() {
    super("The host does not know this device anymore. Pair it again.");
  }
}

const HELLO_LINE = new TextEncoder().encode(HELLO_REQUEST_LINE);

/**
 * The session both paths run after their socket is open: Noise IK as the initiator, pinned to the paired host key, on the
 * kind `suite` names (contract v1.14). hc's hello rides in message 1 where the kind carries early bytes, so its answer
 * can come back with message 2 instead of a round trip later (#1271); on session-pq-eph it goes after the handshake.
 */
export async function openSessionOn(
  link: ByteLink,
  settings: ConnectionSettings,
  deps: RelayDeps,
  suite: ClientSuite,
): Promise<SecureSession> {
  const staticKey = await deviceKeyFor(link, deps, settings.keySlot);
  try {
    return await secureLink(link, {
      role: "initiator",
      hostId: settings.hostId,
      staticKey,
      remoteStatic: base64urlDecode(settings.hostKey),
      ...(earlyAllowed(suite) ? { early: HELLO_LINE } : {}),
      recordBatching: true,
      suite,
    });
  } catch (error) {
    if (error instanceof SecureLinkError && error.code === CloseCode.UnknownDevice) throw new DeviceNotPairedError();
    throw error;
  }
}
