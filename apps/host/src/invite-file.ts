import { fingerprintOf, type HostIdentity, relayWebSocketUrl } from "@doriface/crypto";
import type { LinkForm } from "./control-requests.ts";
import { pairingArtifact } from "./pair-link.ts";
import { isRecord } from "./state/files.ts";
import type { PairingStore, PendingPairing } from "./state/pairing.ts";

/** What is told of an offer that connects without asking: where its link is, never the link or the code. */
export interface InviteFile {
  readonly file: string;
  readonly fingerprint: string;
  readonly expiresAt: number;
  readonly scope?: string | undefined;
}

export const OLDER_COMMAND =
  "this host writes the link of an invite that asks nobody to a file it makes: update the command or skill that asked";

/** Writes the offer's link to a file this host makes and deletes with the offer; nothing else hands the link out. */
export function intoInviteFile(
  { identity, pairing }: { readonly identity: HostIdentity; readonly pairing: PairingStore },
  offer: PendingPairing,
  { relay, webOrigin }: LinkForm,
): InviteFile {
  const target = {
    hostId: identity.hostId,
    noiseStaticPub: identity.noise.publicKey,
    signPub: identity.sign.publicKey,
    linkSecret: offer.linkSecret,
    relayUrl: relay,
    ...(offer.mesh ? { mesh: true } : {}),
    ...(offer.agent ? { agent: true } : {}),
  };
  return {
    file: pairing.intoFile(offer, pairingArtifact(target, webOrigin).url),
    fingerprint: fingerprintOf(identity.noise.publicKey),
    expiresAt: offer.expiresAt,
    ...(offer.scope === undefined ? {} : { scope: offer.scope }),
  };
}

/** The form a request names, checked before an offer opens. */
export function requiredLink(link: LinkForm | undefined): LinkForm {
  if (link === undefined) throw new Error(OLDER_COMMAND);
  relayWebSocketUrl(link.relay);
  return link;
}

export function inviteFileFromWire(value: unknown): InviteFile {
  if (
    !isRecord(value) ||
    typeof value["file"] !== "string" ||
    typeof value["fingerprint"] !== "string" ||
    typeof value["expiresAt"] !== "number"
  )
    throw new Error("the running host is older than this command: restart it, then try again");
  return { file: value["file"], fingerprint: value["fingerprint"], expiresAt: value["expiresAt"] };
}

/** What both commands print of it. */
export const inviteFileText = ({ file, fingerprint, expiresAt }: InviteFile): string =>
  `link        in ${file}, for one use\nfingerprint ${fingerprint}\nexpires     ${new Date(expiresAt).toISOString()}\n`;
