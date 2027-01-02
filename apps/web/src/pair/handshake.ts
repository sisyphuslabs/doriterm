import { type HcConnection, openPairing, type PairingRefusal, PairingRefusedError } from "@doriface/client";
import {
  agentPairingCode,
  base64urlEncode,
  closeCodeOf,
  PAIRING_TTL_MS,
  type PairingSecret,
  secureLink,
  SecureLinkError,
} from "@doriface/crypto";
import { CloseCode, connectRelayClient } from "@doriface/relay-client";
import type { OpenConnection } from "../connection/open-connection.ts";
import { BROWSER_DEPS, deviceKeyFor, type RelayDeps } from "../connection/relay-deps.ts";
import { resolveRelayTraffic } from "../connection/relay-traffic.ts";
import type { ConnectionSettings } from "../connection/settings.ts";
import { slotOf } from "./code.ts";
import { isIos, runsInstalled } from "../device/install.ts";
import { OwnKeyError } from "../storage/key-authority.ts";
import { KeyUnreadableError } from "../storage/stored-key.ts";
import { usedInSafariHint } from "./invite-text.ts";
import type { OfferSecret, PairingOffer } from "./fragment.ts";
import { trackPairingAttempted, trackPairingFailed } from "../telemetry/track.ts";

const AGAIN = "Run doriface-host pair again.";

const REASONS: Readonly<Record<OfferSecret["mode"], Readonly<Record<number, string>>>> = {
  code: {
    [CloseCode.CryptoFailure]: "The code doesn't match this host. Check it and try again.",
    // The relay's slot answer cannot say whether a code came from `mesh pair` (#727), and the host refuses a device
    // pairing on a mesh offer with the same 4401 as a spent code, so the sentence names both.
    [CloseCode.UnknownDevice]:
      "This code was used already or has ended. If you did not use it, say no on the computer and open a new one. A mesh invite from doriface-host mesh pair cannot pair this device; run doriface-host pair for that.",
    [CloseCode.HostOffline]: "The host is not connected to the relay. Start doriface-host and try again.",
    [CloseCode.PairSlotUnknown]: "No host is pairing with this code. It may have expired.",
    [CloseCode.RateLimited]: `Too many attempts for this code. Use the QR code or ${AGAIN.toLowerCase()}`,
  },
  link: {
    [CloseCode.CryptoFailure]: `This pairing link doesn't match this host. ${AGAIN}`,
    [CloseCode.UnknownDevice]:
      "This invite was used already or has ended. If you did not use it, say no on the computer and open a new one.",
    [CloseCode.HostOffline]: "The host is not connected to the relay. Start doriface-host and try again.",
    [CloseCode.RateLimited]: "Too many attempts from this network. Wait a few minutes and try again.",
  },
};

/** Why a host that asked its owner did not let this device in. */
const REFUSED: Readonly<Record<PairingRefusal, string>> = {
  denied: "This device was not let in: the owner said no. Ask for a new invite if that was a mistake.",
  expired: "Nobody answered in time, and the invite has ended. Open a new one on the computer.",
  used: "This invite was used already or has ended. Open a new one on the computer.",
};
const LOST_WAITING = "The connection was lost while waiting, and the invite is spent. Open a new one on the computer.";

const OWN_KEY = "This browser could not use its own key, so pairing stopped. The invite still works: use it again.";

/** Why this browser's own key stopped the handshake, which closes with the same code as a wrong link or code (#5529). */
function ownKeyReason(error: unknown): string | undefined {
  const own = error instanceof SecureLinkError ? error.cause : error;
  if (!(own instanceof OwnKeyError)) return undefined;
  return own instanceof KeyUnreadableError ? own.message : OWN_KEY;
}

const UNREACHABLE = "The relay cannot be reached. Check the network and try again.";

export class PairingFailedError extends Error {
  override readonly name = "PairingFailedError";
}

export function pairingFailureReason(
  mode: OfferSecret["mode"],
  closeCode: number | undefined,
  installedOnIos: boolean = isIos() && runsInstalled(),
): string | undefined {
  const reason = closeCode === undefined ? undefined : REASONS[mode][closeCode];
  if (reason === undefined) return undefined;
  return mode === "link" && closeCode === CloseCode.UnknownDevice ? reason + usedInSafariHint(installedOnIos) : reason;
}

function pairingOption(secret: OfferSecret, name: string, wait: boolean): PairingSecret {
  return secret.mode === "code"
    ? { mode: "code", code: secret.code, name, wait }
    : { mode: "link", linkSecret: secret.linkSecret, name, wait };
}

/** The pairing session once the host answered on it: a full hc session, with what a later drop needs to carry it on. */
export interface PairedSession {
  readonly connection: HcConnection;
  /** The session under the connection and how to dial its host again (contract v1.11): an ordinary relay session. */
  readonly session: NonNullable<OpenConnection["session"]>;
}

/** What this device shows while the host asks its owner. */
export interface PairingWait {
  /** The six digits the owner types; only this device ever shows them. */
  readonly digits: string;
  readonly forMs: number;
}

export interface PairingWaitOptions {
  readonly onWaiting: (wait: PairingWait) => void;
  /** Ends the wait, and with it the request on the host. */
  readonly signal?: AbortSignal;
}

/**
 * Runs the pairing session through the relay: a typed code on a `?pair=<slot>` session, a link on an ordinary one.
 * It resolves only after the host answered `hello` on that session, which the host does only once it stored this
 * device, so the next IK session is admitted. The session stays open and is the caller's: a full hc session.
 */
export async function pairWithHost(
  offer: PairingOffer,
  name: string,
  deps: RelayDeps = BROWSER_DEPS,
  wait?: PairingWaitOptions,
): Promise<PairedSession> {
  const startedAt = Date.now();
  let waiting = false;
  const { secret } = offer;
  const pairing = pairingOption(secret, name, wait !== undefined);
  const traffic = resolveRelayTraffic();
  const link = await connectRelayClient({
    relayUrl: offer.relayUrl,
    hostId: offer.hostId,
    ...(secret.mode === "code" ? { pairSlot: slotOf(secret.code) } : {}),
    ...(traffic === undefined ? {} : { traffic }),
  }).catch((error: unknown) => {
    const code = error instanceof Error ? closeCodeOf(error) : undefined;
    trackPairingFailed(secret.mode, code, Date.now() - startedAt);
    const reason = pairingFailureReason(secret.mode, code);
    throw new PairingFailedError(reason ?? UNREACHABLE, { cause: error });
  });
  try {
    const staticKey = await deviceKeyFor(link, deps);
    const secure = await secureLink(link, {
      role: "initiator",
      hostId: offer.hostId,
      staticKey,
      remoteStatic: offer.noiseStaticPub,
      pairing,
      recordBatching: true,
      suite: await deps.pins.quietSuite(offer.hostId),
    });
    await deps.pins.remember(offer.hostId, secure.suiteRecord);
    const leave = (): void => secure.close();
    wait?.signal?.addEventListener("abort", leave, { once: true });
    if (wait?.signal?.aborted === true) leave();
    const connection = await openPairing(secure, {
      waitMs: PAIRING_TTL_MS,
      onWaiting: (forMs) => {
        waiting = true;
        wait?.onWaiting({ digits: agentPairingCode(secure.handshakeHash), forMs });
      },
    }).finally(() => wait?.signal?.removeEventListener("abort", leave));
    trackPairingAttempted(secret.mode, "success", "none", Date.now() - startedAt);
    // Carried on over an ordinary session: the pairing is done, and a slot is for a pairing handshake only.
    const redial = (signal: AbortSignal): ReturnType<typeof connectRelayClient> =>
      connectRelayClient({
        relayUrl: offer.relayUrl,
        hostId: offer.hostId,
        signal,
        ...(traffic === undefined ? {} : { traffic }),
      });
    return { connection, session: { secure, redial } };
  } catch (error) {
    const own = ownKeyReason(error);
    const code = own === undefined && error instanceof Error ? closeCodeOf(error) : undefined;
    trackPairingFailed(secret.mode, code, Date.now() - startedAt);
    const refused = error instanceof PairingRefusedError ? REFUSED[error.reason] : undefined;
    const reason = own ?? refused ?? (waiting ? LOST_WAITING : pairingFailureReason(secret.mode, code));
    throw reason === undefined ? error : new PairingFailedError(reason, { cause: error });
  }
}

/** The paired host as connection settings remember it. */
export interface RememberedHost {
  readonly hostId: string;
  readonly hostKey: string;
  readonly relayUrl: string;
}

/** Pairs, and saves the host only once the pairing session answered `hello`; a failed pairing saves nothing. */
export async function pairAndRemember(
  offer: PairingOffer,
  name: string,
  save: (host: RememberedHost) => void,
  deps: RelayDeps = BROWSER_DEPS,
): Promise<void> {
  (await pairWithHost(offer, name, deps)).connection.close();
  save(rememberedOf(offer));
}

const rememberedOf = (offer: PairingOffer): RememberedHost => ({
  hostId: offer.hostId,
  hostKey: base64urlEncode(offer.noiseStaticPub),
  relayUrl: offer.relayUrl,
});

/** The app's connections, as pairing binds them to the host just paired (`connectionStore` in connection/store.ts). */
export interface PairedConnections {
  readonly settings: ConnectionSettings;
  pair(settings: ConnectionSettings, opened?: OpenConnection): void;
}

/**
 * Pairs, then binds the app to the host on the session the pairing proved, so the workspace opens on it instead of
 * dialing the relay again (#1271); a failed pairing binds nothing.
 */
export async function pairAndOpen(
  offer: PairingOffer,
  name: string,
  connections: PairedConnections,
  deps: RelayDeps = BROWSER_DEPS,
  wait?: PairingWaitOptions,
): Promise<void> {
  const { connection, session } = await pairWithHost(offer, name, deps, wait);
  connections.pair(
    { ...connections.settings, mode: "relay", ...rememberedOf(offer) },
    { connection, path: "relay", session },
  );
}
