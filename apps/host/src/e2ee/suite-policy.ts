import { type Authorization, type ClientHello, CloseCode, type HostSuite } from "@doriface/crypto";
import type { HybridDevices } from "../state/hybrid-devices.ts";

/** What decides whether an X25519 kind is still welcome (contract v1.14 "Choosing a kind"). */
export interface SuitePolicy {
  /** The require switch: every X25519 kind is refused. */
  readonly requireHybrid: boolean;
  readonly devices: HybridDevices;
}

/**
 * A refusal (4401) for an X25519 hello when the require switch is on, or when its key has completed a hybrid session
 * with this host; undefined lets the hello through to the usual authorization.
 */
export function suiteRefusal(hello: ClientHello, policy: SuitePolicy | undefined): Authorization | undefined {
  if (policy === undefined || hello.suite === "hybrid") return undefined;
  if (policy.requireHybrid) {
    return {
      accept: false,
      closeCode: CloseCode.UnknownDevice,
      reason: "this host takes only the hybrid key exchange",
    };
  }
  if (!policy.devices.has(hello.remoteStatic)) return undefined;
  return {
    accept: false,
    closeCode: CloseCode.UnknownDevice,
    reason: "this key has used the hybrid key exchange: an X25519 handshake from it is refused",
  };
}

/** The suite a handshake offers; a key file the host cannot read leaves it on X25519 only, and says why. */
export function offeredSuite(
  policy: { readonly hostSuite: () => HostSuite } | undefined,
  log: (line: string) => void,
): HostSuite | undefined {
  try {
    return policy?.hostSuite();
  } catch (error) {
    log(`suite keys unavailable, X25519 only: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

/** Remembers the key of an established hybrid session, so it can never fall back to X25519 here. */
export function rememberSuite(
  secure: { readonly suite?: "hybrid" | undefined; readonly remoteStatic: Uint8Array },
  policy: SuitePolicy | undefined,
): void {
  if (policy !== undefined && secure.suite === "hybrid") policy.devices.add(secure.remoteStatic);
}
