import {
  base64urlDecode,
  type HostIdentity,
  rawStaticKey,
  type SecureLink,
  secureLink,
  type Stream,
} from "@doriface/crypto";
import { connectRelayClient, systemWakeClock } from "@doriface/relay-client";
import { withPassRetry } from "../relay/pass-retry.ts";
import type { SuitePins } from "../state/suite-pins.ts";
import type { MemberEntry } from "./authorize-index.ts";
import type { Clock } from "./clock.ts";
import type { HostSyncOptions } from "./host-sync.ts";
import { NoUplinkError } from "./no-uplink.ts";

/** The relay must open a member dial's socket within 10 s, as the Noise handshake after it must finish (L-E1). */
export const CONNECT_MS = 10_000;

export interface MemberDial {
  readonly identity: HostIdentity;
  readonly relay: HostSyncOptions["relay"];
  readonly clock: Clock;
  /** The suite records this host pinned for its members: a pinned member is dialed with a hybrid kind only. */
  readonly pins: SuitePins;
}

/**
 * Dials `member` on `stream` through this host's own relay only (a host that keeps no uplink dials no member rather than
 * a default relay), retrying once on a stale relay pass, with the kind the member's pin calls for.
 */
export function dialMember(dial: MemberDial, member: MemberEntry, stream: Stream): Promise<SecureLink> {
  const { proofs, url } = dial.relay;
  return dial.pins.dial(
    member.hostId,
    (suite) => {
      const once = (): Promise<SecureLink> => dialOnce(dial, member, stream, suite);
      return url === undefined ? once() : withPassRetry(once, proofs, url);
    },
    (secure) => secure,
  );
}

async function dialOnce(
  { relay, identity, clock }: MemberDial,
  member: MemberEntry,
  stream: Stream,
  suite: Parameters<Parameters<SuitePins["dial"]>[1]>[0],
): Promise<SecureLink> {
  if (relay.url === undefined) throw new NoUplinkError();
  const link = await opened(
    clock,
    connectRelayClient({
      relayUrl: relay.url,
      hostId: member.hostId,
      ...(relay.createSocket === undefined ? {} : { createSocket: relay.createSocket }),
      ...(relay.proofs === undefined ? {} : { proofs: relay.proofs }),
      wakeClock: relay.wakeClock ?? systemWakeClock,
      ...(relay.traffic === undefined ? {} : { traffic: relay.traffic }),
    }),
  );
  return secureLink(relay.usage?.metered(link, { peer: member.noisePub, kind: stream }) ?? link, {
    role: "initiator",
    hostId: member.hostId,
    staticKey: rawStaticKey(identity.noise),
    remoteStatic: base64urlDecode(member.noisePub),
    stream,
    recordBatching: true,
    suite,
  });
}

/** A socket that has not opened by CONNECT_MS fails the dial; if it opens later, it is closed at once. */
function opened<T extends { close(code?: number, reason?: string): void }>(
  clock: Clock,
  pending: Promise<T>,
): Promise<T> {
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  let late = false;
  const cancel = clock.after(CONNECT_MS, () => {
    late = true;
    reject(new Error(`the relay did not open the socket within ${CONNECT_MS / 1000} s`));
  });
  pending.then(
    (link) => {
      cancel();
      if (late) return link.close(1000, "opened too late");
      return resolve(link);
    },
    (error: unknown) => {
      cancel();
      reject(error);
    },
  );
  return promise;
}
