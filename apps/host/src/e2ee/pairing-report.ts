import { PAIRING_CODE_ATTEMPTS, SessionKind } from "@doriface/crypto";
import type { PairingStore } from "../state/pairing.ts";
import type { HostEvents, PairingRefusal } from "../telemetry/host-events.ts";

/** What a device pairing attempt leaves behind on the host: its log line and its telemetry. */
export interface PairingReportDeps {
  readonly pairing: Pick<PairingStore, "read">;
  readonly log: (line: string) => void;
  readonly events?: Pick<HostEvents, "pairingAttempted"> | undefined;
}

/**
 * Records how a device pairing ended (`refusal` undefined: it completed). A session and a mesh join are no device
 * pairing: the first pairs nothing, and the second is recorded as a mesh action.
 */
export function reportPairing(
  deps: PairingReportDeps,
  hello: { readonly kind: SessionKind; readonly stream?: string | undefined },
  refusal: PairingRefusal | undefined,
): void {
  if (hello.kind === SessionKind.Session || hello.stream === "mesh") return;
  deps.events?.pairingAttempted(hello.kind === SessionKind.PairLink ? "link" : "code", refusal);
}

export function logRetired(deps: PairingReportDeps): void {
  const expiresAt = deps.pairing.read()?.expiresAt;
  const until = expiresAt === undefined ? "it expires" : new Date(expiresAt).toISOString();
  deps.log(
    `pairing code retired after ${PAIRING_CODE_ATTEMPTS} failed attempts; the link still works until ${until}; run doriface-host pair for a new code`,
  );
}
